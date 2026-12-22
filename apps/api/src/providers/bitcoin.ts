import { multiplyDecimals } from '@finance/core';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { cryptoAccount, movedFlow, valuedFlow } from './crypto';
import { readAnswer, send } from './http';
import { krakenMarket } from './kraken-market';
import { POUNDS } from './numbers';
import { pastPrices } from './pound-price';
import {
  ConnectorError,
  type Connector,
  type HistoryContext,
  type HistoryPart,
  type ProviderAccount,
  type ProviderCashFlow,
  type ReadContext,
} from './types';

/*
 * A bitcoin wallet by its public addresses, as Blockstream's explorer shows them to anyone.
 * https://github.com/Blockstream/esplora/blob/master/API.md
 */

const ID = 'bitcoin';
const NAME = 'Bitcoin wallet';
const ORIGIN = 'https://blockstream.info/api/address/';
const DAY = 86_400_000;
/** Looks this far back again: a block's time can be hours off. */
const OVERLAP = 2 * DAY;
const PAUSE_MS = 500;
/** Requests in one part. Each part is stored before the next. */
const PART = 20;
const PAGE = 25;

/** Old addresses start with 1 or 3, newer ones with bc1. */
const ADDRESS = /^(?:[13][1-9A-HJ-NP-Za-km-z]{25,34}|bc1[02-9ac-hj-np-z]{11,71})$/;

function addressesOf({ credentials }: ReadContext): string[] {
  const typed = (credentials['addresses'] ?? '').split(/[\s,;]+/).filter((a) => a !== '');
  const found = typed.map((a) => (/^bc1/i.test(a) ? a.toLowerCase() : a));
  if (found.length === 0 || !found.every((a) => ADDRESS.test(a))) {
    throw new ConnectorError('key_refused', 'That is not a bitcoin address');
  }
  return [...new Set(found)].sort();
}

async function call<T>(context: ReadContext, path: string, schema: z.ZodType<T>): Promise<T> {
  await context.wait(PAUSE_MS);
  const { status, body } = await send(context, NAME, `${ORIGIN}${path}`);
  if (status === 400) throw new ConnectorError('key_refused', 'The explorer refused an address');
  if (status !== 200) throw new ConnectorError('unexpected', `The explorer answered ${status}`);
  return readAnswer(schema, body, NAME);
}

/** Bitcoin from satoshis. */
const bitcoins = (satoshis: number) => multiplyDecimals(String(satoshis), '0.00000001');

const Address = z.object({
  chain_stats: z.object({ funded_txo_sum: z.int(), spent_txo_sum: z.int() }),
});

async function readNow(context: ReadContext): Promise<ProviderAccount[]> {
  const addresses = addressesOf(context);
  let held = 0;
  for (const address of addresses) {
    const { chain_stats: sums } = await call(context, address, Address);
    held += sums.funded_txo_sum - sums.spent_txo_sum;
  }
  const balances = [{ asset: 'BTC', quantity: bitcoins(held) }];
  const data = await cryptoAccount(ID, balances, krakenMarket(context).now, context.now);
  // One wallet, so that an address can be added to it later.
  return [{ externalId: 'main', name: NAME, institution: ID, data }];
}

const Output = z.object({ scriptpubkey_address: z.string().optional(), value: z.int() });
const Transaction = z.object({
  txid: z.string(),
  fee: z.int(),
  vin: z.array(z.object({ prevout: Output.nullable() })),
  vout: z.array(Output),
  status: z.object({ confirmed: z.boolean(), block_time: z.int().optional() }),
});
type Transaction = z.infer<typeof Transaction>;

/**
 * What a transaction did to one address, in satoshis. The first address that paid bears the fee.
 * This looks at no other address of the wallet, so adding one later changes nothing stored before.
 */
function changeOf(tx: Transaction, address: string) {
  const sum = (outputs: readonly (z.infer<typeof Output> | null)[]) =>
    outputs.reduce(
      (total, o) => (o?.scriptpubkey_address === address ? total + o.value : total),
      0,
    );
  const paid = tx.vin.map((input) => input.prevout);
  const fee = paid[0]?.scriptpubkey_address === address ? tx.fee : 0;
  return { moved: sum(tx.vout) - sum(paid) + fee, fee };
}

/** Stands for an address in what is stored beside the encrypted ones. */
const tagOf = (address: string) => createHash('sha256').update(address).digest('hex').slice(0, 16);

/**
 * `readTo`: the addresses in `known` were read to this moment. `walk` is a read under way: the
 * addresses it did, and the one it is at with the last row.
 */
const Cursor = z.object({
  readTo: z.number(),
  known: z.array(z.string()),
  walk: z
    .object({
      top: z.number(),
      done: z.array(z.string()),
      at: z.string().nullable(),
      after: z.string().nullable(),
    })
    .nullable(),
});
type Cursor = z.infer<typeof Cursor>;
const NEVER_READ: Cursor = { readTo: 0, known: [], walk: null };

async function readHistory(context: HistoryContext): Promise<HistoryPart> {
  const [account] = context.accounts;
  if (account === undefined) return { accounts: [], cursor: context.cursor, more: false };
  const cursor = Cursor.safeParse(context.cursor).data ?? NEVER_READ;
  const { top, done, at, after } = cursor.walk ?? {
    top: context.now.getTime(),
    done: [],
    at: null,
    after: null,
  };
  const poundsAt = pastPrices(krakenMarket(context).at);
  const cashFlows: ProviderCashFlow[] = [];

  const add = async (tx: Transaction, address: string, time: Date) => {
    const { moved, fee } = changeOf(tx, address);
    const ref = `${tx.txid}:${tagOf(address)}`;
    const quantity = bitcoins(moved);
    const flows = [
      { ref, kind: movedFlow('BTC', quantity), quantity },
      { ref: `${ref}:fee`, kind: 'fee' as const, quantity: bitcoins(-fee) },
    ];
    for (const flow of flows) {
      cashFlows.push(...(await valuedFlow({ ...flow, asset: 'BTC', at: time }, poundsAt)));
    }
  };

  /** Goes on for `PART` requests. Null when every address is done. */
  const goOn = async (): Promise<Cursor['walk']> => {
    let asked = 0;
    for (const address of addressesOf(context)) {
      const tag = tagOf(address);
      if (done.includes(tag)) continue;
      const from = cursor.known.includes(tag) ? cursor.readTo - OVERLAP : 0;
      let last = tag === at ? after : null;
      for (let more = true; more; asked += 1) {
        if (asked >= PART) return { top, done, at: tag, after: last };
        const path = `${address}/txs/chain${last === null ? '' : `/${last}`}`;
        // From new to old.
        const page = await call(context, path, z.array(Transaction));
        more = page.length === PAGE;
        for (const tx of page) {
          const time = (tx.status.block_time ?? 0) * 1000;
          if (time < from) more = false;
          else if (tx.status.confirmed) await add(tx, address, new Date(time));
          last = tx.txid;
        }
      }
      done.push(tag);
    }
    return null;
  };

  const walk = await goOn();
  return {
    accounts: [{ externalId: account.externalId, data: { currency: POUNDS, cashFlows } }],
    cursor: walk === null ? { readTo: top, known: done, walk } : { ...cursor, walk },
    more: walk !== null,
  };
}

export const bitcoin: Connector = {
  id: ID,
  name: NAME,
  usualType: 'crypto',
  keyless: true,
  untested: true,
  credentials: [{ key: 'addresses', label: 'Addresses', secret: false }],
  steps: [
    'Copy every address of the wallet that has received bitcoin, with a space between them. Never enter a private key or the recovery words.',
    'An extended key, such as an xpub, does not work. Most wallets give a new address for each payment, so an address you leave out is missing from the value. You can add more later.',
    'Blockstream, which looks the addresses up, sees that they are asked for together.',
  ],
  readNow,
  readHistory,
};
