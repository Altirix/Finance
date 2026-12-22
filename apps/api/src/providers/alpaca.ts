import {
  londonDay,
  londonInstant,
  multiplyDecimals,
  type CashFlowKind,
  type InstrumentKind,
} from '@finance/core';
import { z } from 'zod';
import { mergeHoldings } from './holdings';
import { readAnswer, send } from './http';
import { inPence, ratesNow, ratesThen, type PastRate } from './in-pounds';
import { absolute, Decimal, isNegative, isZero, POUNDS } from './numbers';
import {
  ConnectorError,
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
 * Alpaca's Trading API (https://docs.alpaca.markets). A key belongs to one account, and can be made
 * read only; Alpaca does not tell what a key may do. Accounts in dollars are kept in pounds here.
 */

const ORIGIN = 'https://api.alpaca.markets';
const ID = 'alpaca';
const NAME = 'Alpaca';
const PAGE_SIZE = 100;
/** 200 requests a minute are allowed. */
const PAGE_PAUSE_MS = 500;
/** Looks this far back again: payments can be corrected days later. */
const OVERLAP_MS = 30 * 86_400_000;

async function get(context: ReadContext, path: string): Promise<unknown> {
  const { key = '', secret = '' } = context.credentials;
  const { status, body } = await send(context, NAME, `${ORIGIN}${path}`, {
    headers: { 'APCA-API-KEY-ID': key, 'APCA-API-SECRET-KEY': secret },
  });
  if (status === 401) throw new ConnectorError('key_refused', `${NAME} refused the key`);
  if (status === 403) throw new ConnectorError('key_lacks_access', `The ${NAME} key lacks access`);
  if (status !== 200) throw new ConnectorError('unexpected', `${NAME} answered ${status}`);
  return body;
}

const Account = z.object({
  id: z.string(),
  currency: z.string().default('USD'),
  cash: Decimal,
  equity: Decimal,
});
const Positions = z.array(
  z.object({
    symbol: z.string(),
    asset_class: z.string(),
    side: z.string(),
    qty: Decimal,
    market_value: Decimal.nullish(),
  }),
);

const KINDS = new Map<string, InstrumentKind>([
  ['us_equity', 'share'],
  ['global_equity', 'share'],
  ['crypto', 'crypto'],
  ['treasury', 'bond'],
  ['corporate', 'bond'],
]);

/** The coin of "BTC/USD", or of the older "BTCUSD". */
const coinOf = (pair: string) => pair.replace(/\/.*$|USD$/, '');

/** By symbol: an activity gives no other id. */
function toInstrument(kind: InstrumentKind, listed: string): ProviderInstrument {
  const symbol = kind === 'crypto' ? coinOf(listed) : listed;
  return { kind, name: symbol, symbol, isin: null, localId: symbol };
}

async function readNow(context: ReadContext): Promise<ProviderAccount[]> {
  const account = readAnswer(Account, await get(context, '/v2/account'), 'account');
  const positions = readAnswer(Positions, await get(context, '/v2/positions'), 'positions');
  const rate = ratesNow(context);
  const pence = (amount: string) => inPence(amount, account.currency, rate);
  const date = londonDay(context.now);

  const items: ProviderHolding[] = [];
  for (const { symbol, asset_class, side, qty, market_value: value } of positions) {
    const kind = KINDS.get(asset_class);
    if (kind === undefined || side !== 'long' || isZero(qty)) continue;
    items.push({
      instrument: toInstrument(kind, symbol),
      quantity: qty,
      // What dollars cost in pounds depends on the day: the orders tell.
      cost: null,
      value: value == null ? null : await pence(value),
    });
  }
  const total = await pence(account.equity);
  return [
    {
      externalId: account.id,
      name: NAME,
      institution: ID,
      data: {
        currency: POUNDS,
        ...(total === null ? {} : { values: [{ date, total, cash: await pence(account.cash) }] }),
        holdings: { date, items: mergeHoldings(ID, items) },
      },
    },
  ];
}

const Activity = z.object({
  id: z.string(),
  activity_type: z.string(),
  status: z.string().nullish(),
  symbol: z.string().nullish(),
  qty: Decimal.nullish(),
  price: Decimal.nullish(),
  side: z.string().nullish(),
  transaction_time: z
    .string()
    .refine((text) => !Number.isNaN(Date.parse(text)))
    .nullish(),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}/)
    .nullish(),
  net_amount: Decimal.nullish(),
  currency: z.string().nullish(),
});
type Activity = z.infer<typeof Activity>;

/** Null for what moves no money, such as a share split. */
function flowKind(type: string, amount: string): CashFlowKind | null {
  switch (type) {
    case 'CSD':
    case 'CSW':
    case 'TRANS':
      return isNegative(amount) ? 'withdrawal' : 'contribution';
    case 'ACATC':
    case 'JNLC':
      return isNegative(amount) ? 'transfer_out' : 'transfer_in';
    case 'DIV':
    case 'CGD':
      return 'dividend';
    case 'DIVNRA':
    case 'INTNRA':
    case 'INTTW':
      return 'tax';
    case 'INT':
      return 'interest';
    case 'FEE':
    case 'CFEE':
    case 'DIVFEE':
    case 'PTC':
    case 'PTR':
      return 'fee';
    default:
      return null;
  }
}

/** Such as AAPL261218C00150000. The app does not keep options. */
const OPTION = /^[A-Z]{1,6}\d{6}[CP]\d{8}$/;

async function toOrder(item: Activity, rateAt: PastRate): Promise<ProviderOrder[]> {
  const { id, symbol, qty, price, side, transaction_time: time } = item;
  if (symbol == null || qty == null || price == null || side == null || time == null) return [];
  if (OPTION.test(symbol) || isZero(qty)) return [];
  const at = new Date(time);
  const kind = symbol.includes('/') ? 'crypto' : 'share';
  const worth = multiplyDecimals(absolute(qty), price);
  const total = await inPence(worth, 'USD', (currency) => rateAt(currency, at));
  if (total === null) return [];
  return [
    {
      ref: id,
      instrument: toInstrument(kind, symbol),
      side: side.startsWith('sell') ? 'sell' : 'buy',
      executedAt: at,
      quantity: absolute(qty),
      unitPrice: price,
      priceCurrency: 'USD',
      total,
      // Alpaca lists its fees apart, for a day and not for an order.
      fees: null,
    },
  ];
}

async function toFlow(item: Activity, rateAt: PastRate): Promise<ProviderCashFlow[]> {
  const { id, activity_type: type, symbol, net_amount: net, currency } = item;
  const date = item.date?.slice(0, 10);
  if (net == null || date === undefined || item.status === 'canceled') return [];
  const kind = flowKind(type, net);
  if (kind === null) return [];
  const at = londonInstant(date, '12:00:00');
  const amount = await inPence(net, currency ?? 'USD', (c) => rateAt(c, at));
  if (amount === null || amount === 0) return [];
  const instrument = symbol
    ? toInstrument(symbol.includes('/') ? 'crypto' : 'share', symbol)
    : null;
  return [{ ref: id, kind, date, amount, instrument, note: null }];
}

/** `after` is the last activity read, and `readTo` when a read last reached the end. */
const Cursor = z.object({ after: z.string().nullable(), readTo: z.number().nullable() });

/** One page in each part, the oldest first. */
async function readHistory(context: HistoryContext): Promise<HistoryPart> {
  const stored = Cursor.safeParse(context.cursor);
  const { after, readTo } = stored.success ? stored.data : { after: null, readTo: null };
  if (after !== null) await context.wait(PAGE_PAUSE_MS);
  const query = new URLSearchParams({
    direction: 'asc',
    page_size: String(PAGE_SIZE),
    ...(readTo === null ? {} : { after: new Date(readTo - OVERLAP_MS).toISOString().slice(0, 10) }),
    ...(after === null ? {} : { page_token: after }),
  });
  const page = readAnswer(
    z.array(Activity),
    await get(context, `/v2/account/activities?${query}`),
    'activities',
  );
  const rateAt = ratesThen(context);
  const orders: ProviderOrder[] = [];
  const cashFlows: ProviderCashFlow[] = [];
  for (const item of page) {
    if (item.activity_type === 'FILL') orders.push(...(await toOrder(item, rateAt)));
    else cashFlows.push(...(await toFlow(item, rateAt)));
  }
  const last = page.length === PAGE_SIZE ? page.at(-1) : undefined;
  return {
    accounts: context.accounts.map(({ externalId }) => ({
      externalId,
      data: { currency: POUNDS, orders, cashFlows },
    })),
    cursor:
      last === undefined
        ? { after: null, readTo: context.now.getTime() }
        : { after: last.id, readTo },
    more: last !== undefined,
  };
}

export const alpaca: Connector = {
  id: ID,
  name: NAME,
  usualType: 'general',
  untested: true,
  credentials: [
    { key: 'key', label: 'API key ID', secret: false },
    { key: 'secret', label: 'Secret key', secret: true },
  ],
  steps: [
    'Sign in at app.alpaca.markets and choose your live account, not the paper one.',
    'Make a new API key and choose Read only as its access.',
    'Copy the key ID and the secret key now: Alpaca shows the secret once.',
    'Alpaca does not tell Finance what a key can do, so check that it says Read only.',
  ],
  readNow,
  readHistory,
};
