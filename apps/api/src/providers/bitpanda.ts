import { addDecimals, londonDay } from '@finance/core';
import { z } from 'zod';
import { coin, isCurrency, movedFlow, tradeOrders, valuedFlow, type PoundsAt } from './crypto';
import { mergeHoldings } from './holdings';
import { readAnswer, send } from './http';
import { krakenMarket } from './kraken-market';
import { absolute, Decimal, isNegative, isZero, minorOf, negated, POUNDS } from './numbers';
import { pastPrices } from './pound-price';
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

/* Bitpanda: coins, metals, shares and funds, all kept in pounds. https://docs.public.bitpanda.com */

const ID = 'bitpanda';
const NAME = 'Bitpanda';
const ORIGIN = 'https://api.public.bitpanda.com/v1/';
const DAY = 86_400_000;
/** Looks this far back again: a deposit can take days to be booked. */
const OVERLAP = 14 * DAY;
const PAUSE_MS = 500;
/** Requests in one part. Each part is stored before the next. */
const PART = 20;
const PAGE = 100;
/** Ids asked for at once: they go in the address. */
const IDS = 50;

async function call<T>(
  context: ReadContext,
  path: string,
  schema: z.ZodType<T>,
  query: Record<string, string> = {},
): Promise<T> {
  await context.wait(PAUSE_MS);
  const url = `${ORIGIN}${path}?${new URLSearchParams(query)}`;
  const headers = { 'x-api-key': context.credentials['key'] ?? '' };
  const { status, body } = await send(context, NAME, url, { headers });
  if (status === 401) throw new ConnectorError('key_refused', `${NAME} refused the key`);
  if (status === 403) {
    throw new ConnectorError('key_lacks_access', `The ${NAME} key lacks a permission`);
  }
  if (status !== 200) throw new ConnectorError('unexpected', `${NAME} answered ${status}`);
  return readAnswer(schema, body, `${NAME} ${path}`);
}

/* What the ids stand for. */

const Currencies = z.object({ data: z.array(z.object({ id: z.string(), symbol: z.string() })) });
const Asset = z.object({
  id: z.string(),
  name: z.string(),
  symbol: z.string(),
  isin: z.string().nullish(),
  type: z.string().nullish(),
  group: z.string().nullish(),
});
const Assets = z.object({ data: z.array(Asset) });

function instrumentOf(asset: z.infer<typeof Asset>): ProviderInstrument {
  const { id, name, symbol } = asset;
  const isin = asset.isin == null || asset.isin === '' ? null : asset.isin;
  const words = `${asset.type ?? ''} ${asset.group ?? ''}`.toLowerCase();
  // A coin is the same one as at the other exchanges, so it goes by its symbol.
  if (/crypto|coin|token/.test(words)) return { ...coin(symbol), name };
  const kind = /etf/.test(words)
    ? 'etf'
    : /stock|equity|security/.test(words) || isin !== null
      ? 'share'
      : 'other';
  return { kind, name, symbol, isin, localId: id };
}

async function instrumentsOf(context: ReadContext, ids: Iterable<string>) {
  const found = new Map<string, ProviderInstrument>();
  const left = [...new Set(ids)];
  while (left.length > 0) {
    const query = { id: left.splice(0, IDS).join(','), page_size: String(PAGE) };
    const { data } = await call(context, 'assets', Assets, query);
    for (const asset of data) found.set(asset.id, instrumentOf(asset));
  }
  return found;
}

const currenciesOf = async (context: ReadContext) =>
  new Map((await call(context, 'currencies', Currencies)).data.map((c) => [c.id, c.symbol]));

/* What is held now. */

const Key = z.object({ data: z.object({ scopes: z.array(z.string()) }) });
const Value = z.object({ value: Decimal });
const Portfolio = z.object({
  data: z.array(
    z.object({
      asset_id: z.string().nullish(),
      currency_id: z.string().nullish(),
      balance: Value,
      /** In the currency that was asked for. */
      currency_balance: Value.nullish(),
    }),
  ),
});

async function readNow(context: ReadContext): Promise<ProviderAccount[]> {
  const { scopes } = (await call(context, 'api-keys/current', Key)).data;
  if (scopes.some((scope) => scope.endsWith('-write'))) {
    throw new ConnectorError('key_too_powerful', `The ${NAME} key can do more than read`);
  }
  if (!scopes.includes('balance') || !scopes.includes('transaction')) {
    throw new ConnectorError('key_lacks_access', `The ${NAME} key lacks a permission`);
  }
  const currencies = await currenciesOf(context);
  const pounds = [...currencies].find(([, symbol]) => symbol === POUNDS)?.[0];
  if (pounds === undefined) throw new ConnectorError('unexpected', `${NAME} lists no pounds`);
  const query = { equivalent_currency_id: pounds };
  const { data } = await call(context, 'portfolio', Portfolio, query);
  const instruments = await instrumentsOf(
    context,
    data.flatMap((p) => p.asset_id ?? []),
  );
  const items: ProviderHolding[] = [];
  let cash = 0;
  for (const { asset_id: id, balance, currency_balance: worth } of data) {
    const value = worth == null ? null : minorOf(worth.value);
    const instrument = id == null ? undefined : instruments.get(id);
    if (id == null) cash += value ?? 0;
    else if (instrument === undefined) {
      throw new ConnectorError('unexpected', `${NAME} holds something that it does not list`);
    } else if (!isZero(balance.value)) {
      items.push({ instrument, quantity: balance.value, cost: null, value });
    }
  }
  const held = mergeHoldings(ID, items);
  const total = held.reduce((sum, h) => sum + (h.value ?? 0), cash);
  const date = londonDay(context.now);
  return [
    {
      externalId: 'main',
      name: NAME,
      institution: ID,
      data: {
        currency: POUNDS,
        values: [{ date, total, cash }],
        holdings: { date, items: held },
      },
    },
  ];
}

/* History. */

const Transaction = z.object({
  transaction_id: z.string(),
  status: z.string(),
  asset_id: z.string().nullish(),
  currency_id: z.string().nullish(),
  asset_amount: Value,
  fee_amount: Value.nullish(),
  flow: z.string(),
  credited_at: z.iso.datetime({ offset: true }),
  trade: z.object({ trade_id: z.string() }).nullish(),
});
type Transaction = z.infer<typeof Transaction>;
const Operation = z.object({
  operation_id: z.string(),
  operation_type: z.string(),
  transactions: z.array(Transaction),
});
type Operation = z.infer<typeof Operation>;
const Operations = z.object({
  data: z.array(Operation),
  next_cursor: z.string().nullish(),
  has_next_page: z.boolean(),
});

/** `readTo`: all was read to this moment. `walk` is a read under way, from new to old. */
const Cursor = z.object({
  readTo: z.number().nullable(),
  walk: z.object({ top: z.number(), after: z.string() }).nullable(),
});
type Cursor = z.infer<typeof Cursor>;

interface Books {
  currencies: ReadonlyMap<string, string>;
  instruments: ReadonlyMap<string, ProviderInstrument>;
  poundsAt: PoundsAt;
  orders: ProviderOrder[];
  cashFlows: ProviderCashFlow[];
}

/** What moved, added up: a move between your own wallets there comes to nothing. */
function netOf(transactions: readonly Transaction[]) {
  const sums = new Map<string, string>();
  for (const tx of transactions) {
    const id = tx.asset_id ?? tx.currency_id;
    if (id == null || tx.status !== 'BOOKED_BALANCE_CHANGED') continue;
    const { value } = isZero(tx.asset_amount.value)
      ? (tx.fee_amount ?? tx.asset_amount)
      : tx.asset_amount;
    const amount = absolute(value);
    const signed = tx.flow === 'OUTGOING' ? negated(amount) : amount;
    sums.set(id, addDecimals([sums.get(id) ?? '0', signed]));
  }
  return [...sums].filter(([, amount]) => !isZero(amount));
}

/** A purchase or a sale: an asset one way and a currency the other. A swap is two of them. */
async function addTrade(books: Books, ref: string, at: Date, transactions: Transaction[]) {
  const sides = netOf(transactions);
  const money = sides.find(([id]) => books.currencies.has(id));
  const other = sides.find(([id]) => books.instruments.has(id));
  if (money === undefined || other === undefined) return;
  const [asset, amount] = other;
  const side = (name: string, quantity: string) => ({
    asset: name,
    quantity: absolute(quantity),
    fee: '0',
  });
  const [paid, got] = [side(books.currencies.get(money[0]) ?? '', money[1]), side(asset, amount)];
  const orders = await tradeOrders(
    { ref, at, ...(isNegative(amount) ? { out: got, into: paid } : { out: paid, into: got }) },
    books.poundsAt,
  );
  const instrument = books.instruments.get(asset) as ProviderInstrument;
  books.orders.push(...orders.map((order) => ({ ...order, instrument })));
}

/** Bitpanda does not document its types of operation, so this goes by the words in them. */
function kindOf(type: string, asset: string, quantity: string): ProviderCashFlow['kind'] {
  if (/fee|premium/i.test(type)) return 'fee';
  if (/dividend/i.test(type)) return 'dividend';
  if (/reward|interest|earn|cashback|bonus/i.test(type) && !isNegative(quantity)) return 'interest';
  return movedFlow(asset, quantity);
}

async function addOperation(books: Books, operation: Operation): Promise<void> {
  const { operation_id: id, operation_type: type, transactions } = operation;
  const [first] = transactions;
  if (first === undefined) return;
  const at = new Date(first.credited_at);
  const isFee = kindOf(type, POUNDS, '-1') === 'fee';
  const trades = Map.groupBy(isFee ? [] : transactions, (tx) => tx.trade?.trade_id);
  for (const [trade, parts] of trades) {
    if (trade !== undefined) await addTrade(books, `trade:${trade}`, at, parts);
  }
  const others = transactions.filter((tx) => isFee || tx.trade == null);
  for (const [what, quantity] of netOf(others)) {
    const instrument = books.instruments.get(what) ?? null;
    const asset = books.currencies.get(what) ?? instrument?.symbol;
    if (asset == null) continue;
    const kind = kindOf(type, asset, quantity);
    const flows = await valuedFlow(
      { ref: `${id}:${what}`, kind, asset, quantity, at },
      // A share has no price at Kraken, and a coin there can have the same symbol.
      instrument === null || instrument.kind === 'crypto'
        ? books.poundsAt
        : () => Promise.resolve(null),
    );
    books.cashFlows.push(
      ...flows.map((f) => ({ ...f, instrument: isCurrency(asset) ? null : instrument })),
    );
  }
}

async function readHistory(context: HistoryContext): Promise<HistoryPart> {
  const [account] = context.accounts;
  if (account === undefined) return { accounts: [], cursor: context.cursor, more: false };
  const { readTo, walk } = Cursor.safeParse(context.cursor).data ?? { readTo: null, walk: null };
  const top = walk?.top ?? context.now.getTime();
  const operations: Operation[] = [];
  let after: string | null = walk?.after ?? null;
  for (let asked = 0; asked < PART; asked += 1) {
    const page: z.infer<typeof Operations> = await call(context, 'operations', Operations, {
      page_size: String(PAGE),
      to: new Date(top).toISOString(),
      ...(readTo === null ? {} : { from: new Date(readTo - OVERLAP).toISOString() }),
      ...(after === null ? {} : { cursor: after }),
    });
    operations.push(...page.data);
    after = page.has_next_page ? (page.next_cursor ?? null) : null;
    if (after === null) break;
  }
  const books: Books = {
    currencies: await currenciesOf(context),
    instruments: await instrumentsOf(
      context,
      operations.flatMap((o) => o.transactions.flatMap((tx) => tx.asset_id ?? [])),
    ),
    poundsAt: pastPrices(krakenMarket(context).at),
    orders: [],
    cashFlows: [],
  };
  for (const operation of operations) await addOperation(books, operation);
  const { orders, cashFlows } = books;
  return {
    accounts: [{ externalId: account.externalId, data: { currency: POUNDS, orders, cashFlows } }],
    cursor: {
      readTo: after === null ? top : readTo,
      walk: after === null ? null : { top, after },
    } satisfies Cursor,
    more: after !== null,
  };
}

export const bitpanda: Connector = {
  id: ID,
  name: NAME,
  usualType: 'crypto',
  untested: true,
  credentials: [{ key: 'key', label: 'API key', secret: true }],
  steps: [
    'Sign in to Bitpanda, open Account settings, then API Keys, and start a new key.',
    'Turn on only balance and transaction. Finance refuses a key that can trade, stake or change your card.',
    'Choose the longest expiry. A key lasts a year at most, so replace it here before then.',
  ],
  readNow,
  readHistory,
};
