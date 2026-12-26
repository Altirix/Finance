import {
  addDecimals,
  divideDecimals,
  institutionName,
  londonDay,
  MAX_ACCOUNT_NAME,
  multiplyDecimals,
  type AccountType,
  type CashFlowKind,
  type ConnectionProblem,
  type InstitutionId,
  type InstrumentKind,
  type ShareMoveKind,
} from '@finance/core';
import { createHmac } from 'node:crypto';
import { z } from 'zod';
import { accountByAccount } from './account-history';
import { mergeHoldings } from './holdings';
import { readAnswer, send } from './http';
import { inPence, inPounds, ratesNow, ratesThen, type PastRate, type Rate } from './in-pounds';
import { absolute, Decimal, inMajorUnits, isNegative, isZero, minorOf, POUNDS } from './numbers';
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
  type ProviderShareMove,
  type ReadContext,
} from './types';

/*
 * SnapTrade (https://docs.snaptrade.com) reads many brokers, most without an API of their own. The
 * person signs in to them at SnapTrade, never here; Finance has a Personal API key, which reads
 * every broker connected there. Accounts are kept in pounds: many brokers say dollars.
 */

const ORIGIN = 'https://api.snaptrade.com';
const ID = 'snaptrade';
const NAME = 'SnapTrade';

/**
 * The brokers that Finance has a name for, by SnapTrade's name for them without spaces and signs.
 * Any other broker is read too: its accounts are at "other", and named after it.
 */
const BROKERS = new Map<string, InstitutionId>([
  ['ajbell', 'ajbell'],
  ['robinhood', 'robinhood'],
  ['interactivebrokers', 'interactivebrokers'],
  ['ibkr', 'interactivebrokers'],
  ['etoro', 'etoro'],
  ['alpaca', 'alpaca'],
  ['tastytrade', 'tastytrade'],
  ['hargreaveslansdown', 'hargreaveslansdown'],
  // Plain "Vanguard" is the American one.
  ['vanguarduk', 'vanguarduk'],
  ['degiro', 'degiro'],
  ['xtb', 'xtb'],
  ['trading212', 'trading212'],
  ['kraken', 'kraken'],
  ['binance', 'binance'],
]);

/** 2: units that moved without money are read too. 3: also a split with an amount. */
const HISTORY_VERSION = 3;

/** The most that one page can have. */
const PAGE_SIZE = 1000;
/** A Personal key may ask 10 times a minute about one account. */
const PAGE_PAUSE_MS = 7000;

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

interface Broker {
  institution: InstitutionId;
  name: string;
  /** What the ids of its accounts start with. */
  key: string;
}

function brokerOf(brokerage: { slug?: string | null; name?: string | null }): Broker {
  const keys = [brokerage.slug, brokerage.name].map((n) =>
    (n ?? '').toLowerCase().replace(/[^a-z0-9]/g, ''),
  );
  for (const key of keys) {
    const institution = BROKERS.get(key);
    if (institution !== undefined) {
      return { institution, name: institutionName(institution), key: institution };
    }
  }
  return {
    institution: 'other',
    name: brokerage.name || brokerage.slug || 'Broker',
    key: keys.find((k) => k !== '') ?? 'other',
  };
}

interface Listed {
  /** SnapTrade's id. It changes when the person connects the broker anew. */
  id: string;
  /** The broker's own id where it gives one, so the account is found again after that. */
  externalId: string;
  institution: string;
  name: string;
  type: AccountType | undefined;
  /** SnapTrade can no longer sign in, and answers with old data; or it could trade. */
  problem: ConnectionProblem | undefined;
  /** False while SnapTrade still collects the older transactions. */
  historyReady: boolean;
}

/** The investment accounts at every broker that is connected at SnapTrade. */
async function listAccounts(context: ReadContext): Promise<Listed[]> {
  const logins = readAnswer(Logins, await get(context, '/authorizations'), 'connections');
  const { results } = readAnswer(Accounts, await get(context, '/accounts/all'), 'accounts');
  return results.flatMap((account) => {
    const login = logins.find((l) => l.id === account.connection_id);
    if (login === undefined) return [];
    if (account.kind !== 'investment' || account.is_paper === true) return [];
    const broker = brokerOf(login.brokerage);
    const canTrade = login.type != null && login.type !== 'read';
    const name = account.display_name?.trim() || account.masked_account_number || 'account';
    return [
      {
        id: account.id,
        externalId: `${broker.key}:${account.institution_account_id ?? account.id}`,
        institution: broker.institution,
        name: (name.toLowerCase().includes(broker.name.toLowerCase())
          ? name
          : `${broker.name} ${name}`
        ).slice(0, MAX_ACCOUNT_NAME),
        type:
          typeOf(`${account.raw_type ?? ''} ${account.display_name ?? ''}`) ??
          // The usual account at "other" is one at a bank.
          (broker.institution === 'other' ? 'general' : undefined),
        problem: canTrade
          ? 'key_too_powerful'
          : login.disabled === true
            ? 'sign_in_again'
            : undefined,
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
  // An investment trust: a fund with a charge, that trades and is billed like an ETF.
  ['cef', 'etf'],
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
  const rate = ratesNow(context);
  const read: ProviderAccount[] = [];
  for (const { id, externalId, name, institution, type, problem } of await listAccounts(context)) {
    const facts = { externalId, name, institution, type };
    read.push(
      problem !== undefined
        ? { ...facts, data: { currency: POUNDS }, problem }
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
interface Collected {
  orders: ProviderOrder[];
  shareMoves: ProviderShareMove[];
  cashFlows: ProviderCashFlow[];
}

/** Brokers do not agree on the sign of these. */
const ALWAYS_OUT: ReadonlySet<CashFlowKind> = new Set(['withdrawal', 'fee', 'tax']);

const SPLITS: ReadonlySet<string> = new Set(['SPLIT', 'STOCK_DIVIDEND']);
/**
 * Units that moved without money. Null for one that is about cash or options, and for a transfer:
 * what was paid at the other broker is not known here. SnapTrade has no type for a merger and its
 * list of types is open, so any other type can be a side of one.
 */
function moveKind(item: Transaction): ShareMoveKind | null {
  if (SPLITS.has(item.type)) return 'split';
  if (item.type.startsWith('OPTION') || flowKind(item, '0') !== null) return null;
  return 'swap';
}

function toShareMove(item: Transaction, ref: string): ProviderShareMove | null {
  const instrument = toInstrument(item.instrument);
  const kind = moveKind(item);
  const { units } = item;
  if (instrument === null || kind === null || units == null || isZero(units)) return null;
  // Brokers do not agree on the sign of a purchase or sale.
  const side = SIDES.get(item.type as 'BUY');
  const out = side === undefined ? isNegative(units) : side === 'sell';
  const quantity = `${out ? '-' : ''}${absolute(units)}`;
  return { ref, instrument, kind, date: londonDay(new Date(item.date)), quantity };
}

/** Adds one transaction to `data`. One that cannot be turned into pounds is left out. */
async function addTransaction(
  data: Collected,
  item: Transaction,
  ref: string,
  rateAt: PastRate,
): Promise<void> {
  const at = new Date(item.date);
  const { amount, units, fee } = item;
  const currency = item.priced_in?.code ?? item.instrument?.currency ?? POUNDS;
  // No cash moves in a split: some brokers still write what the shares are worth.
  if (amount == null || isZero(amount) || item.type === 'SPLIT') {
    const move = toShareMove(item, ref);
    if (move !== null) data.shareMoves.push(move);
    return;
  }
  const instrument = toInstrument(item.instrument);
  const side = SIDES.get(item.type as 'BUY');
  const kind = side === undefined ? flowKind(item, amount) : null;
  if (side === undefined && kind === null) return;
  const pounds = (decimal: string) => inPence(absolute(decimal), currency, (c) => rateAt(c, at));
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

const readHistory = (context: HistoryContext): Promise<HistoryPart> =>
  accountByAccount(
    context,
    async (externalId, startDate) => {
      const account = (await listAccounts(context)).find((a) => a.externalId === externalId);
      if (account === undefined || account.problem !== undefined) return null;

      const rateAt = ratesThen(context);
      const refOf = refMaker();
      const data = { currency: POUNDS, orders: [], shareMoves: [], cashFlows: [] };
      for (let offset = 0, more = true; more; offset += PAGE_SIZE) {
        if (offset > 0) await context.wait(PAGE_PAUSE_MS);
        const path = `/accounts/${encodeURIComponent(account.id)}/transactions`;
        const query = {
          ...(startDate === null ? {} : { startDate }),
          offset: String(offset),
          limit: String(PAGE_SIZE),
        };
        const page = readAnswer(Page, await get(context, path, query), 'transactions');
        for (const item of page.data) await addTransaction(data, item, refOf(item), rateAt);
        more = page.data.length > 0 && offset + PAGE_SIZE < page.pagination.total;
      }
      return { data, complete: account.historyReady };
    },
    HISTORY_VERSION,
  );

export const snaptrade: Connector = {
  id: ID,
  name: NAME,
  usualType: 'general',
  reads: [...new Set(BROKERS.values())],
  manyAccounts: true,
  untested: true,
  credentials: [
    { key: 'clientId', label: 'Client ID', secret: false },
    { key: 'consumerKey', label: 'Consumer key', secret: true },
  ],
  steps: [
    'Make a free SnapTrade Personal account at dashboard.snaptrade.com, and turn on two-factor sign-in.',
    'Connect your brokers there, for reading only. It has AJ Bell, Hargreaves Lansdown, Vanguard UK, Interactive Brokers, eToro, DEGIRO, XTB, Robinhood and more; the list is at snaptrade.com/brokerage-integrations.',
    'You sign in to the brokers at SnapTrade, which then sees your holdings and transactions. Finance never gets those sign-ins.',
    'Open dashboard.snaptrade.com/api-key and make a Personal API key.',
    'Copy the client ID and the consumer key. Finance reads every broker you connected there, so leave out one that you connect here with its own key.',
  ],
  readNow,
  readHistory,
};
