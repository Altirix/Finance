import type { CashFlowKind } from '@finance/core';
import { createHash, createHmac } from 'node:crypto';
import { z } from 'zod';
import { cryptoAccount, movedFlow, tradeOrders, valuedFlow, type PoundsAt } from './crypto';
import { readAnswer, send } from './http';
import { KRAKEN_ORIGIN, krakenAsset, krakenMarket, krakenResult } from './kraken-market';
import { absolute, Decimal, isNegative, isZero, negated, POUNDS } from './numbers';
import { pastPrices } from './pound-price';
import {
  ConnectorError,
  type Connector,
  type HistoryContext,
  type HistoryPart,
  type ProviderAccount,
  type ProviderCashFlow,
  type ProviderOrder,
  type ReadContext,
} from './types';

/* Kraken's spot API (https://docs.kraken.com/api). */

const ID = 'kraken';

/** What a key may do and still be view-only. Anything else, known or new, is refused. */
const VIEW_ONLY = new Set([
  'query-funds',
  'query-open-trades',
  'query-closed-trades',
  'query-ledger',
  'export-data',
]);
const NEEDED = ['query-funds', 'query-ledger'];

/** The value of `API-Sign`. `body` is the request's body and holds the nonce. */
export function krakenSignature(secret: string, path: string, nonce: string, body: string): string {
  const digest = createHash('sha256')
    .update(nonce + body)
    .digest();
  return createHmac('sha512', Buffer.from(secret, 'base64'))
    .update(path)
    .update(digest)
    .digest('base64');
}

/** Kraken refuses a nonce that is not above the key's last one. */
let lastNonce = 0;
function nextNonce(): string {
  lastNonce = Math.max(lastNonce + 1, Date.now() * 1000);
  return String(lastNonce);
}

async function call(
  context: ReadContext,
  method: string,
  params: Record<string, string> = {},
): Promise<unknown> {
  const { key = '', secret = '' } = context.credentials;
  const path = `/0/private/${method}`;
  const nonce = nextNonce();
  const body = new URLSearchParams({ nonce, ...params }).toString();
  return krakenResult(
    await send(context, 'Kraken', `${KRAKEN_ORIGIN}${path}`, {
      method: 'POST',
      headers: {
        'API-Key': key,
        'API-Sign': krakenSignature(secret, path, nonce, body),
        'content-type': 'application/x-www-form-urlencoded',
      },
      body,
    }),
  );
}

const KeyInfo = z.object({ permissions: z.array(z.string()), iban: z.string().nullish() });
const Balances = z.record(z.string(), z.object({ balance: Decimal }));

async function readNow(context: ReadContext): Promise<ProviderAccount[]> {
  const info = readAnswer(KeyInfo, await call(context, 'GetApiKeyInfo'), 'key');
  if (info.permissions.some((p) => !VIEW_ONLY.has(p))) {
    throw new ConnectorError('key_too_powerful', 'The Kraken key can do more than read');
  }
  if (NEEDED.some((p) => !info.permissions.includes(p))) {
    throw new ConnectorError('key_lacks_access', 'The Kraken key lacks a permission');
  }
  const balances = readAnswer(Balances, await call(context, 'BalanceEx'), 'balances');
  const held = Object.entries(balances).map(([name, { balance }]) => ({
    asset: krakenAsset(name),
    quantity: balance,
  }));
  const data = await cryptoAccount(ID, held, krakenMarket(context).now, context.now);
  // Kraken's public account number, the same for every key of the account.
  return [{ externalId: info.iban ?? 'main', name: 'Kraken', institution: ID, data }];
}

/** A ledger request counts 2, and the counter of a new account goes down by 1 in 3 seconds. */
const PAGE_PAUSE_MS = 7000;
const PAGE_SIZE = 50;
const PAGES_PER_READ = 5;
/** Looks this far back again, in seconds. */
const OVERLAP = 7 * 86_400;

const Ledger = z.object({
  ledger: z.record(
    z.string(),
    z.object({
      refid: z.string(),
      time: z.number(),
      type: z.string(),
      subtype: z.string().nullish(),
      asset: z.string(),
      amount: Decimal,
      fee: Decimal,
    }),
  ),
});
type Entry = z.infer<typeof Ledger>['ledger'][string] & { id: string };

/** The two sides of an exchange share a `refid`. */
const EXCHANGES = new Set(['trade', 'spend', 'receive', 'conversion']);
const MOVES = new Set(['deposit', 'withdrawal', 'custodytransfer', 'transfer']);

function flowKindOf(entry: Entry): CashFlowKind | null {
  const subtype = entry.subtype ?? '';
  if (MOVES.has(entry.type)) {
    // Between the coins you can spend and the staked ones: nothing left the account.
    return subtype.includes('staking') ? null : movedFlow(krakenAsset(entry.asset), entry.amount);
  }
  if (entry.type === 'staking' || entry.type === 'reward') return 'interest';
  return entry.type === 'earn' && subtype === 'reward' ? 'interest' : null;
}

async function flowsOf(entry: Entry, poundsAt: PoundsAt): Promise<ProviderCashFlow[]> {
  const kind = flowKindOf(entry);
  if (kind === null) return [];
  const facts = { asset: krakenAsset(entry.asset), at: new Date(entry.time * 1000) };
  const ref = `ledger:${entry.id}`;
  return [
    ...(await valuedFlow({ ref, kind, quantity: entry.amount, ...facts }, poundsAt)),
    ...(await valuedFlow(
      { ref: `${ref}:fee`, kind: 'fee', quantity: negated(absolute(entry.fee)), ...facts },
      poundsAt,
    )),
  ];
}

async function ordersOf(entries: readonly Entry[], poundsAt: PoundsAt): Promise<ProviderOrder[]> {
  const byRef = new Map<string, Entry[]>();
  for (const e of entries) byRef.set(e.refid, [...(byRef.get(e.refid) ?? []), e]);
  const orders: ProviderOrder[] = [];
  for (const [refid, sides] of byRef) {
    const out = sides.find((e) => isNegative(e.amount));
    const into = sides.find((e) => !isNegative(e.amount) && !isZero(e.amount));
    if (out === undefined || into === undefined) continue;
    const side = (e: Entry) => ({
      asset: krakenAsset(e.asset),
      quantity: absolute(e.amount),
      fee: absolute(e.fee),
    });
    orders.push(
      ...(await tradeOrders(
        { ref: `trade:${refid}`, at: new Date(into.time * 1000), out: side(out), into: side(into) },
        poundsAt,
      )),
    );
  }
  return orders;
}

/**
 * The ledger runs from new to old. `readTo` is the moment up to which it was read to its end;
 * `walk` is a read under way: it started at `top` and goes on below `end`. In seconds.
 */
const Cursor = z.object({
  readTo: z.number().nullable(),
  walk: z.object({ top: z.number(), end: z.number() }).nullable(),
});

async function readHistory(context: HistoryContext): Promise<HistoryPart> {
  const [account] = context.accounts;
  if (account === undefined) return { accounts: [], cursor: context.cursor, more: false };
  const stored = Cursor.safeParse(context.cursor);
  const cursor = stored.success ? stored.data : { readTo: null, walk: null };
  const nowSeconds = Math.ceil(context.now.getTime() / 1000);
  let walk = cursor.walk ?? { top: nowSeconds, end: nowSeconds };
  const poundsAt = pastPrices(krakenMarket(context).at);
  const orders: ProviderOrder[] = [];
  const cashFlows: ProviderCashFlow[] = [];
  const part = (next: z.infer<typeof Cursor>): HistoryPart => ({
    accounts: [{ externalId: account.externalId, data: { currency: POUNDS, orders, cashFlows } }],
    cursor: next,
    more: next.walk !== null,
  });

  for (let page = 0; page < PAGES_PER_READ; page += 1) {
    await context.wait(PAGE_PAUSE_MS);
    const answer = await call(context, 'Ledgers', {
      end: String(walk.end),
      without_count: 'true',
      ...(cursor.readTo === null ? {} : { start: String(cursor.readTo - OVERLAP) }),
    });
    const entries = Object.entries(readAnswer(Ledger, answer, 'ledger').ledger).map(
      ([id, entry]) => ({ id, ...entry }),
    );
    orders.push(
      ...(await ordersOf(
        entries.filter((e) => EXCHANGES.has(e.type)),
        poundsAt,
      )),
    );
    for (const entry of entries) cashFlows.push(...(await flowsOf(entry, poundsAt)));

    if (entries.length < PAGE_SIZE) return part({ readTo: walk.top, walk: null });
    // The last second is read again: both sides of an exchange have one time, and the page may
    // have ended between them.
    const oldest = Math.ceil(Math.min(...entries.map((e) => e.time)));
    walk = { ...walk, end: Math.min(oldest, walk.end - 1) };
  }
  return part({ ...cursor, walk });
}

export const kraken: Connector = {
  id: ID,
  name: 'Kraken',
  usualType: 'crypto',
  credentials: [
    { key: 'key', label: 'API key', secret: false },
    { key: 'secret', label: 'Private key', secret: true },
  ],
  steps: [
    'Sign in to Kraken Pro, open Settings, then API, and create an API key.',
    'Turn on only Query Funds and Query Ledger Entries. Turn the WebSocket interface off.',
    'Copy both keys. Finance refuses a key that can trade or move money.',
  ],
  readNow,
  readHistory,
};
