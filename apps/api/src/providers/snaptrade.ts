import {
  addDecimals,
  divideDecimals,
  londonDay,
  MAX_ACCOUNT_NAME,
  multiplyDecimals,
  type AccountType,
  type CashFlowKind,
  type InstrumentKind,
} from '@finance/core';
import { createHmac } from 'node:crypto';
import { z } from 'zod';
import { mergeHoldings } from './holdings';
import { readAnswer, send } from './http';
import { krakenMarket } from './kraken-market';
import { absolute, Decimal, inMajorUnits, isNegative, isZero, minorOf, POUNDS } from './numbers';
import { pastPrices, poundPrice } from './pound-price';
import {
  ConnectorError,
  type AccountData,
  type Connector,
  type HistoryContext,
  type HistoryPart,
  type ProviderAccount,
  type ProviderCashFlow,
  type ProviderHolding,
  type ProviderInstrument,
  type ProviderOrder,
  type ReadContext,
} from './types';

/*
 * SnapTrade (https://docs.snaptrade.com) reads brokers that have no API of their own. The person
 * signs in to the brokers at SnapTrade, never here; Finance has a Personal API key, which reads
 * every broker connected there. Accounts are kept in pounds: Robinhood can say dollars.
 */

const ORIGIN = 'https://api.snaptrade.com';
const ID = 'snaptrade';
const NAME = 'SnapTrade';

/** The brokers that are read, by SnapTrade's name for them without spaces and signs. */
const BROKERS = new Map([
  ['ajbell', { institution: 'ajbell', name: 'AJ Bell' }],
  ['robinhood', { institution: 'robinhood', name: 'Robinhood' }],
]);

/** The most that one page can have. */
const PAGE_SIZE = 1000;
/** A Personal key may ask 10 times a minute about one account. */
const PAGE_PAUSE_MS = 7000;
/** Looks this far back again: brokers list some transactions days late. */
const OVERLAP_MS = 30 * 86_400_000;

/** The signature of a request without a body. */
export function snapTradeSignature(consumerKey: string, path: string, query: string): string {
  // The keys have to be in this order, from a to z.
  const signed = JSON.stringify({ content: null, path, query });
  return createHmac('sha256', encodeURI(consumerKey)).update(signed).digest('base64');
}

async function get(
  context: ReadContext,
  path: string,
  more: Record<string, string> = {},
): Promise<unknown> {
  const { clientId = '', consumerKey = '' } = context.credentials;
  const timestamp = String(Math.floor(context.now.getTime() / 1000));
  const query = new URLSearchParams({ ...more, clientId, timestamp }).toString();
  const { status, body } = await send(context, NAME, `${ORIGIN}${path}?${query}`, {
    headers: { signature: snapTradeSignature(consumerKey, path, query) },
  });
  if (status === 401) throw new ConnectorError('key_refused', `${NAME} refused the key`);
  if (status === 402) throw new ConnectorError('sign_in_again', `${NAME} lost a sign-in`);
  if (status === 403) throw new ConnectorError('key_lacks_access', `The ${NAME} key lacks access`);
  if (status !== 200) throw new ConnectorError('unexpected', `${NAME} answered ${status}`);
  return body;
}

const Logins = z.array(
  z.object({
    id: z.string(),
    brokerage: z.object({ slug: z.string().nullish(), name: z.string().nullish() }),
    type: z.string().nullish(),
    disabled: z.boolean().nullish(),
  }),
);

const Accounts = z.object({
  results: z.array(
    z.object({
      kind: z.string(),
      id: z.string(),
      connection_id: z.string(),
      display_name: z.string().nullish(),
      masked_account_number: z.string().nullish(),
      institution_account_id: z.string().nullish(),
      raw_type: z.string().nullish(),
      is_paper: z.boolean().nullish(),
      sync_status: z
        .object({
          transactions: z.object({ initial_sync_completed: z.boolean().nullish() }).nullish(),
        })
        .nullish(),
    }),
  ),
});

const brokerOf = (name: string | null | undefined) =>
  BROKERS.get((name ?? '').toLowerCase().replace(/[^a-z]/g, ''));

interface Listed {
  /** SnapTrade's id. It changes when the person connects the broker anew. */
  id: string;
  /** The broker's own id where it gives one, so the account is found again after that. */
  externalId: string;
  institution: string;
  name: string;
  type: AccountType | undefined;
  /** SnapTrade can no longer sign in, and answers with old data. */
  signedOut: boolean;
  /** False while SnapTrade still collects the older transactions. */
  historyReady: boolean;
}

/** The accounts at the brokers of BROKERS. Others that are connected at SnapTrade are left out. */
async function listAccounts(context: ReadContext): Promise<Listed[]> {
  const logins = readAnswer(Logins, await get(context, '/authorizations'), 'connections');
  const { results } = readAnswer(Accounts, await get(context, '/accounts/all'), 'accounts');
  return results.flatMap((account) => {
    const login = logins.find((l) => l.id === account.connection_id);
    const broker = brokerOf(login?.brokerage.slug) ?? brokerOf(login?.brokerage.name);
    if (login === undefined || broker === undefined) return [];
    if (account.kind !== 'investment' || account.is_paper === true) return [];
    if (login.type != null && login.type !== 'read') {
      throw new ConnectorError('key_too_powerful', `A ${NAME} connection can trade`);
    }
    const name = account.display_name?.trim() || account.masked_account_number || 'account';
    return [
      {
        id: account.id,
        externalId: `${broker.institution}:${account.institution_account_id ?? account.id}`,
        institution: broker.institution,
        name: (name.toLowerCase().includes(broker.name.toLowerCase())
          ? name
          : `${broker.name} ${name}`
        ).slice(0, MAX_ACCOUNT_NAME),
        type: typeOf(`${account.raw_type ?? ''} ${account.display_name ?? ''}`),
        signedOut: login.disabled === true,
        historyReady: account.sync_status?.transactions?.initial_sync_completed !== false,
      },
    ];
  });
}

/** The first that fits. The person can change the type later. */
const TYPES: readonly [RegExp, AccountType][] = [
  [/\b(lifetime|lisa)\b/i, 'isa_lifetime'],
  [/\b(sipp|pension)\b/i, 'pension_personal'],
  [/\bcash isa\b/i, 'isa_cash'],
  [/\bisa\b/i, 'isa_stocks'],
  [/\b(dealing|general|gia|individual)\b/i, 'general'],
];
const typeOf = (text: string) =>
  TYPES.find(([pattern]) => pattern.test(text.replaceAll('_', ' ')))?.[1];

const Instrument = z.object({
  kind: z.string(),
  id: z.string().nullish(),
  symbol: z.string().nullish(),
  raw_symbol: z.string().nullish(),
  description: z.string().nullish(),
  currency: z.string().nullish(),
});

const KINDS = new Map<string, InstrumentKind>([
  ['stock', 'share'],
  ['preferred_stock', 'share'],
  ['adr', 'share'],
  ['etf', 'etf'],
  ['mutualfund', 'fund'],
  ['cef', 'fund'],
  ['bond', 'bond'],
  ['crypto', 'crypto'],
  ['other', 'other'],
]);

/** Null for cash, and for options and the like, which the app does not keep. */
function toInstrument(
  given: z.infer<typeof Instrument> | null | undefined,
): ProviderInstrument | null {
  const kind = KINDS.get(given?.kind ?? '');
  if (given?.id == null || kind === undefined) return null;
  const symbol = given.raw_symbol || given.symbol || null;
  return {
    kind,
    name: given.description || symbol || 'Unnamed holding',
    symbol,
    // There is no field for it, but some funds have it as their symbol. Others are ignored later.
    isin: symbol,
    localId: given.id,
  };
}

const Money = z.object({ amount: Decimal, currency: z.string() });
const Freshness = z.object({
  as_of: z.string().refine((text) => !Number.isNaN(Date.parse(text))),
});
const Balances = z.object({
  net_value: Money.nullish(),
  cash: z.array(Money),
  data_freshness: Freshness,
});
const Positions = z.object({
  results: z.array(
    z.object({
      instrument: Instrument,
      units: Decimal.nullish(),
      price: Decimal.nullish(),
      cost_basis: Decimal.nullish(),
      currency: z.string().nullish(),
      cash_equivalent: z.boolean().nullish(),
    }),
  ),
  data_freshness: Freshness,
});

/** What one unit of a currency is worth in pounds, or null when nothing says. */
type Rate = (currency: string) => Promise<string | null>;

/** An amount in pounds, as decimal text. */
async function inPounds(amount: string, currency: string, rate: Rate): Promise<string | null> {
  const major = inMajorUnits(amount, currency);
  const pounds = await rate(major.currency);
  return pounds === null ? null : multiplyDecimals(major.price, pounds);
}

async function readAccount(context: ReadContext, id: string, rate: Rate): Promise<AccountData> {
  const path = `/accounts/${encodeURIComponent(id)}`;
  const balances = readAnswer(Balances, await get(context, `${path}/balances/v2`), 'balances');
  const positions = readAnswer(Positions, await get(context, `${path}/positions/all`), 'positions');

  const items: ProviderHolding[] = [];
  for (const p of positions.results) {
    const instrument = toInstrument(p.instrument);
    // Money market funds that the broker counts as cash are in the cash already.
    if (instrument === null || p.cash_equivalent === true) continue;
    if (p.units == null || isZero(p.units) || isNegative(p.units)) continue;
    const currency = p.currency ?? p.instrument.currency;
    const total = (each: string | null | undefined) =>
      each == null || currency == null ? null : multiplyDecimals(p.units as string, each);
    const value = total(p.price);
    const cost = total(p.cost_basis);
    const paid = cost === null ? null : inMajorUnits(cost, currency as string);
    const worth = value === null ? null : await inPounds(value, currency as string, rate);
    items.push({
      instrument,
      quantity: p.units,
      // What another currency cost in pounds depends on the day it was bought: the orders tell.
      cost: paid?.currency === POUNDS ? minorOf(paid.price) : null,
      value: worth === null ? null : minorOf(worth),
    });
  }

  const cash = await Promise.all(balances.cash.map((c) => inPounds(c.amount, c.currency, rate)));
  const cashInPounds = cash.includes(null) ? null : addDecimals(cash as string[]);
  const { net_value: net } = balances;
  const total = net == null ? null : await inPounds(net.amount, net.currency, rate);
  return {
    currency: POUNDS,
    // The day SnapTrade asked the broker: it can answer with something older.
    ...(total === null
      ? {}
      : {
          values: [
            {
              date: dayOf(balances.data_freshness.as_of),
              total: minorOf(total),
              cash: cashInPounds === null ? null : minorOf(cashInPounds),
            },
          ],
        }),
    holdings: { date: dayOf(positions.data_freshness.as_of), items: mergeHoldings(ID, items) },
  };
}

const dayOf = (instant: string) => londonDay(new Date(instant));

async function readNow(context: ReadContext): Promise<ProviderAccount[]> {
  const market = krakenMarket(context);
  const rate: Rate = (currency) => poundPrice(currency, market.now);
  const read: ProviderAccount[] = [];
  for (const { id, externalId, name, institution, type, signedOut } of await listAccounts(
    context,
  )) {
    const facts = { externalId, name, institution, type };
    read.push(
      signedOut
        ? { ...facts, data: { currency: POUNDS }, problem: 'sign_in_again' }
        : { ...facts, data: await readAccount(context, id, rate) },
    );
  }
  return read;
}

const Transaction = z.object({
  transaction_id: z.string().nullish(),
  type: z.string(),
  date: z.string().refine((text) => !Number.isNaN(Date.parse(text))),
  description: z.string().nullish(),
  instrument: Instrument.nullish(),
  priced_in: z.object({ kind: z.string(), code: z.string().nullish() }).nullish(),
  amount: Decimal.nullish(),
  price: Decimal.nullish(),
  units: Decimal.nullish(),
  fee: Decimal.nullish(),
});
type Transaction = z.infer<typeof Transaction>;
const Page = z.object({
  data: z.array(Transaction),
  pagination: z.object({ total: z.number() }),
});

/** Money added for the person, which a broker lists as a payment in. */
const ADDED: readonly [RegExp, CashFlowKind][] = [
  [/\btax (relief|reclaim)\b/i, 'tax_relief'],
  [/\b(government|lisa|lifetime isa) bonus\b/i, 'government_bonus'],
  [/\bemployer\b/i, 'employer_contribution'],
  [/\btransfer\b/i, 'transfer_in'],
];

/** Null for what is not money in or out: a share split, an option that ended. */
function flowKind({ type, description }: Transaction, amount: string): CashFlowKind | null {
  switch (type) {
    case 'CONTRIBUTION':
      return ADDED.find(([pattern]) => pattern.test(description ?? ''))?.[1] ?? 'contribution';
    case 'WITHDRAWAL':
      return 'withdrawal';
    case 'DIVIDEND':
    case 'SUBSTITUTE_DIVIDEND':
    case 'CAPITAL_GAINS_LONG':
    case 'CAPITAL_GAINS_SHORT':
      return 'dividend';
    case 'INTEREST':
      return 'interest';
    case 'FEE':
      return 'fee';
    case 'TAX':
      return 'tax';
    case 'TRANSFER':
    case 'EXTERNAL_ASSET_TRANSFER_IN':
    case 'EXTERNAL_ASSET_TRANSFER_OUT':
      return isNegative(amount) ? 'transfer_out' : 'transfer_in';
    default:
      return null;
  }
}

const SIDES = new Map([
  ['BUY', 'buy'],
  ['REI', 'buy'],
  ['SELL', 'sell'],
] as const);
/** Brokers do not agree on the sign of these. */
const ALWAYS_OUT: ReadonlySet<CashFlowKind> = new Set(['withdrawal', 'fee', 'tax']);

/** Adds one transaction to `data`. One that cannot be turned into pounds is left out. */
async function addTransaction(
  data: { orders: ProviderOrder[]; cashFlows: ProviderCashFlow[] },
  item: Transaction,
  ref: string,
  rateAt: (currency: string, at: Date) => Promise<string | null>,
): Promise<void> {
  const at = new Date(item.date);
  const { amount, units, fee } = item;
  const currency = item.priced_in?.code ?? item.instrument?.currency ?? POUNDS;
  if (amount == null || isZero(amount)) return;
  const instrument = toInstrument(item.instrument);
  const side = SIDES.get(item.type as 'BUY');
  const kind = side === undefined ? flowKind(item, amount) : null;
  if (side === undefined && kind === null) return;
  const pounds = async (decimal: string) => {
    const value = await inPounds(absolute(decimal), currency, (c) => rateAt(c, at));
    return value === null ? null : minorOf(value);
  };
  const total = await pounds(amount);
  if (total === null) return;

  if (kind !== null) {
    if (total === 0) return;
    const out = isNegative(amount) || ALWAYS_OUT.has(kind);
    const date = londonDay(at);
    data.cashFlows.push({ ref, kind, date, amount: out ? -total : total, instrument, note: null });
    return;
  }
  if (side === undefined || instrument === null || units == null || isZero(units)) return;
  const quantity = absolute(units);
  const priced =
    item.price == null || isZero(item.price)
      ? divideDecimals(absolute(amount), quantity)
      : absolute(item.price);
  const { price, currency: priceCurrency } = inMajorUnits(priced, currency);
  data.orders.push({
    ref,
    instrument,
    side,
    executedAt: at,
    quantity,
    unitPrice: price,
    priceCurrency,
    total,
    // SnapTrade writes zero when the broker gives no fee.
    fees: fee == null || isZero(fee) ? null : await pounds(fee),
  });
}

/** Gives each transaction its id, or one made of its facts when the broker has none. */
function refMaker(): (item: Transaction) => string {
  const seen = new Map<string, number>();
  return (item) => {
    if (item.transaction_id) return `transaction:${item.transaction_id}`;
    const { type, date, instrument, units, amount } = item;
    const facts = [type, date, instrument?.id, units, amount].map((f) => f ?? '').join('|');
    const count = (seen.get(facts) ?? 0) + 1;
    seen.set(facts, count);
    return `facts:${facts}|${count}`;
  };
}

/**
 * `readTo` is when each account was last read to its end; `left` has the accounts that a read
 * under way still has to do.
 */
const Cursor = z.object({
  readTo: z.record(z.string(), z.number()),
  left: z.array(z.string()).nullable(),
});

/** One account in each part. */
async function readHistory(context: HistoryContext): Promise<HistoryPart> {
  const stored = Cursor.safeParse(context.cursor);
  const { readTo, left } = stored.success ? stored.data : { readTo: {}, left: null };
  const [externalId, ...rest] = left ?? context.accounts.map((a) => a.externalId);
  const part = (accounts: HistoryPart['accounts'], done: Record<string, number>): HistoryPart => ({
    accounts,
    cursor: { readTo: done, left: rest.length === 0 ? null : rest },
    more: rest.length > 0,
  });
  const account = (await listAccounts(context)).find((a) => a.externalId === externalId);
  if (account === undefined || account.signedOut) return part([], readTo);

  const last = readTo[account.externalId];
  const from: Record<string, string> =
    last === undefined ? {} : { startDate: new Date(last - OVERLAP_MS).toISOString().slice(0, 10) };
  const rateAt = pastPrices(krakenMarket(context).at);
  const refOf = refMaker();
  const data = { currency: POUNDS, orders: [], cashFlows: [] };
  for (let offset = 0, more = true; more; offset += PAGE_SIZE) {
    if (offset > 0) await context.wait(PAGE_PAUSE_MS);
    const path = `/accounts/${encodeURIComponent(account.id)}/transactions`;
    const query = { ...from, offset: String(offset), limit: String(PAGE_SIZE) };
    const page = readAnswer(Page, await get(context, path, query), 'transactions');
    for (const item of page.data) await addTransaction(data, item, refOf(item), rateAt);
    more = page.data.length > 0 && offset + PAGE_SIZE < page.pagination.total;
  }
  return part(
    [{ externalId: account.externalId, data }],
    account.historyReady ? { ...readTo, [account.externalId]: context.now.getTime() } : readTo,
  );
}

export const snaptrade: Connector = {
  id: ID,
  name: 'AJ Bell, Robinhood',
  usualType: 'general',
  manyAccounts: true,
  credentials: [
    { key: 'clientId', label: 'Client ID', secret: false },
    { key: 'consumerKey', label: 'Consumer key', secret: true },
  ],
  steps: [
    'Make a free SnapTrade Personal account at dashboard.snaptrade.com, and turn on two-factor sign-in.',
    'Connect AJ Bell and Robinhood there, for reading only. You sign in to them at SnapTrade, which then sees your holdings and transactions. Finance never gets those sign-ins.',
    'Open dashboard.snaptrade.com/api-key and make a Personal API key.',
    'Copy the client ID and the consumer key. Finance reads AJ Bell and Robinhood with them, and leaves out every other broker.',
  ],
  readNow,
  readHistory,
};
