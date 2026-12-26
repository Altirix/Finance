import { addDecimals, londonDay, type CashFlowKind } from '@finance/core';
import { z } from 'zod';
import { mergeHoldings } from './holdings';
import { readAnswer, send } from './http';
import { absolute, Decimal, inMajorUnits, isNegative, isZero, minorOf, negated } from './numbers';
import { CardState, cardIsGoing, NO_CARD, readCard, startCard } from './trading212-card';
import {
  ConnectorError,
  type AccountData,
  type Connector,
  type HistoryContext,
  type HistoryPart,
  type ProviderAccount,
  type ProviderCashFlow,
  type ProviderInstrument,
  type ProviderOrder,
  type ReadContext,
} from './types';

/*
 * Trading 212's public API (https://docs.trading212.com/api). A key belongs to one account: the
 * Invest account and the ISA each have their own.
 */

const ORIGIN = 'https://live.trading212.com';
const API = '/api/v0/equity';
const ID = 'trading212';
const NAME = 'Trading 212';

/** The history lists allow 20 requests a minute each, and allowed 6 before. */
const PAGE_PAUSE_MS = 10_000;
const PAGE_SIZE = 50;
const PAGES_PER_READ = 5;
/** Looks this far back again: an order can fill, and a payment can be corrected, days later. */
const OVERLAP_MS = 30 * 86_400_000;

/** A GET, or a POST when there is something to send. */
async function get(context: ReadContext, path: string, ask?: object): Promise<unknown> {
  const { key = '', secret = '' } = context.credentials;
  const headers = {
    authorization: `Basic ${Buffer.from(`${key}:${secret}`).toString('base64')}`,
  };
  const { status, body } = await send(
    context,
    NAME,
    `${ORIGIN}${path}`,
    ask === undefined
      ? { headers }
      : {
          method: 'POST',
          headers: { ...headers, 'content-type': 'application/json' },
          body: JSON.stringify(ask),
        },
  );
  if (status === 401) throw new ConnectorError('key_refused', `${NAME} refused the key`);
  if (status === 403) {
    throw new ConnectorError('key_lacks_access', `The ${NAME} key lacks a permission`);
  }
  if (status !== 200) throw new ConnectorError('unexpected', `${NAME} answered ${status}`);
  return body;
}

const Instrument = z.object({
  ticker: z.string(),
  name: z.string().nullish(),
  isin: z.string().nullish(),
  currency: z.string().nullish(),
});

const Summary = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  currency: z.string(),
  totalValue: Decimal,
  cash: z.object({
    availableToTrade: Decimal,
    inPies: Decimal.nullish(),
    reservedForOrders: Decimal.nullish(),
  }),
  investments: z.object({ currentValue: Decimal }),
});

const Positions = z.array(
  z.object({
    instrument: Instrument,
    quantity: Decimal,
    walletImpact: z.object({
      currency: z.string(),
      currentValue: Decimal.nullish(),
      totalCost: Decimal.nullish(),
    }),
  }),
);

/** "VUAGl_EQ" is VUAG in London, "AAPL_US_EQ" is AAPL. */
const symbolOf = (ticker: string) => (ticker.split('_')[0] ?? ticker).replace(/[a-z]$/, '');

const toInstrument = (i: z.infer<typeof Instrument>): ProviderInstrument => ({
  // The API does not say what it is; most exchange-traded funds say so in their name.
  kind: /\b(ETF|UCITS)\b/i.test(i.name ?? '') ? 'etf' : 'other',
  name: i.name ?? symbolOf(i.ticker),
  symbol: symbolOf(i.ticker),
  isin: i.isin ?? null,
  localId: i.ticker,
});

/**
 * The whole value and its cash. The API's own total is used, but its description can also be read as
 * "investments only": then the cash is added.
 */
function totals({ totalValue, cash, investments, currency }: z.infer<typeof Summary>) {
  const parts = [cash.availableToTrade, cash.inPies ?? '0', cash.reservedForOrders ?? '0'];
  const listedCash = minorOf(addDecimals(parts), currency);
  const invested = minorOf(investments.currentValue, currency);
  const total = minorOf(totalValue, currency);
  return total === invested
    ? { total: invested + listedCash, cash: listedCash }
    : { total, cash: total - invested };
}

async function readNow(context: ReadContext): Promise<ProviderAccount[]> {
  const summary = readAnswer(Summary, await get(context, `${API}/account/summary`), 'summary');
  const positions = readAnswer(Positions, await get(context, `${API}/positions`), 'positions');
  const { currency } = summary;
  const date = londonDay(context.now);
  const inAccount = (amount: string | null | undefined, of: string) =>
    amount == null || of !== currency ? null : minorOf(amount, currency);
  return [
    {
      externalId: summary.id,
      name: NAME,
      institution: ID,
      data: {
        currency,
        values: [{ date, ...totals(summary) }],
        holdings: {
          date,
          items: mergeHoldings(
            ID,
            positions
              .filter((p) => !isZero(p.quantity))
              .map(({ instrument, quantity, walletImpact: w }) => ({
                instrument: toInstrument(instrument),
                quantity,
                cost: inAccount(w.totalCost, w.currency),
                value: inAccount(w.currentValue, w.currency),
              })),
          ),
        },
      },
    },
  ];
}

const Instant = z.string().refine((text) => !Number.isNaN(Date.parse(text)));

const OrderItem = z.object({
  fill: z
    .object({
      id: z.union([z.string(), z.number()]),
      type: z.string(),
      filledAt: Instant,
      price: Decimal,
      quantity: Decimal,
      walletImpact: z.object({
        currency: z.string(),
        netValue: Decimal,
        taxes: z.array(z.object({ currency: z.string().nullish(), quantity: Decimal })).nullish(),
      }),
    })
    .nullish(),
  order: z.object({
    createdAt: Instant,
    side: z.enum(['BUY', 'SELL']),
    instrument: Instrument,
    currency: z.string().nullish(),
  }),
});

const DividendItem = z.object({
  reference: z.string(),
  amount: Decimal,
  currency: z.string().nullish(),
  paidOn: Instant,
  ticker: z.string(),
  instrument: Instrument.nullish(),
});

const TransactionItem = z.object({
  reference: z.string(),
  type: z.string(),
  amount: Decimal,
  currency: z.string().nullish(),
  dateTime: Instant,
});

/** Null for an order that was not a trade: cancelled, or a split or other corporate action. */
function toOrder(item: z.infer<typeof OrderItem>, currency: string): ProviderOrder | null {
  const { fill, order } = item;
  if (fill == null || fill.type !== 'TRADE' || isZero(fill.quantity)) return null;
  const { walletImpact: wallet } = fill;
  if (wallet.currency !== currency) return null;
  const quoted = order.instrument.currency ?? order.currency;
  if (quoted == null) return null;
  const { price, currency: priceCurrency } = inMajorUnits(fill.price, quoted);
  const taxes = wallet.taxes ?? [];
  return {
    ref: `fill:${fill.id}`,
    instrument: toInstrument(order.instrument),
    side: order.side === 'BUY' ? 'buy' : 'sell',
    executedAt: new Date(fill.filledAt),
    quantity: absolute(fill.quantity),
    unitPrice: price,
    priceCurrency,
    total: minorOf(absolute(wallet.netValue), currency),
    fees: taxes.every((t) => t.currency == null || t.currency === currency)
      ? minorOf(addDecimals(taxes.map((t) => absolute(t.quantity))), currency)
      : null,
  };
}

function flowKind(type: string, amount: string): { kind: CashFlowKind; amount: string } | null {
  const out = negated(absolute(amount));
  switch (type) {
    case 'DEPOSIT':
      return { kind: 'contribution', amount };
    case 'WITHDRAW':
      return { kind: 'withdrawal', amount: out };
    case 'FEE':
      return { kind: 'fee', amount: out };
    case 'TRANSFER':
      return { kind: isNegative(amount) ? 'transfer_out' : 'transfer_in', amount };
    case 'INTEREST_ON_FREE_CASH':
    case 'LENDING_INTEREST':
      return { kind: 'interest', amount };
    default:
      return null;
  }
}

function toFlow(
  item: { ref: string; at: string; currency: string | null | undefined; kind: CashFlowKind },
  amount: string,
  instrument: ProviderInstrument | null,
  currency: string,
): ProviderCashFlow[] {
  if ((item.currency ?? currency) !== currency) return [];
  const minor = minorOf(amount, currency);
  if (minor === 0) return [];
  const date = londonDay(new Date(item.at));
  return [{ ref: item.ref, kind: item.kind, date, amount: minor, instrument, note: null }];
}

interface Feed {
  path: string;
  /** What one page says, and the time of each item on it. */
  read: (items: unknown, currency: string) => { data: Partial<AccountData>; times: string[] };
}

const FEEDS = {
  orders: {
    path: `${API}/history/orders`,
    read: (raw, currency) => {
      const items = readAnswer(z.array(OrderItem), raw, 'orders');
      return {
        data: { orders: items.flatMap((i) => toOrder(i, currency) ?? []) },
        times: items.map((i) => i.fill?.filledAt ?? i.order.createdAt),
      };
    },
  },
  transactions: {
    path: `${API}/history/transactions`,
    read: (raw, currency) => {
      const items = readAnswer(z.array(TransactionItem), raw, 'transactions');
      return {
        data: {
          cashFlows: items.flatMap((i) => {
            const flow = flowKind(i.type, i.amount);
            const facts = {
              ref: `transaction:${i.reference}`,
              at: i.dateTime,
              currency: i.currency,
            };
            return flow === null
              ? []
              : toFlow({ ...facts, kind: flow.kind }, flow.amount, null, currency);
          }),
        },
        times: items.map((i) => i.dateTime),
      };
    },
  },
  dividends: {
    path: `${API}/history/dividends`,
    read: (raw, currency) => {
      const items = readAnswer(z.array(DividendItem), raw, 'dividends');
      return {
        data: {
          cashFlows: items.flatMap((i) =>
            toFlow(
              {
                ref: `dividend:${i.reference}`,
                at: i.paidOn,
                currency: i.currency,
                kind: 'dividend',
              },
              i.amount,
              toInstrument(i.instrument ?? { ticker: i.ticker }),
              currency,
            ),
          ),
        },
        times: items.map((i) => i.paidOn),
      };
    },
  },
} satisfies Record<string, Feed>;
type FeedName = keyof typeof FEEDS;
const FEED_NAMES = Object.keys(FEEDS) as FeedName[];

const Page = z.object({ items: z.unknown(), nextPagePath: z.string().nullish() });

/**
 * The lists run from new to old. `readTo` is how far each was read to its end; `walk` is a read
 * under way, so a stopped one goes on where it was.
 */
const Cursor = z.object({
  readTo: z.partialRecord(z.enum(FEED_NAMES), z.number()),
  walk: z.object({ feed: z.enum(FEED_NAMES), query: z.string(), startedAt: z.number() }).nullable(),
  /** What the card paid is read after the lists. */
  card: CardState.default(NO_CARD),
});

const OUT: ReadonlySet<CashFlowKind> = new Set(['withdrawal', 'transfer_out']);

/** The query of the next page, or null on the last one. Its path is not followed. */
function nextQuery(path: string | null | undefined): string | null {
  const query = path?.slice(path.indexOf('?') + 1) ?? '';
  const cursor = new URLSearchParams(query).get('cursor');
  return cursor === null || cursor === '' || cursor === 'null' ? null : query;
}

async function readHistory(context: HistoryContext): Promise<HistoryPart> {
  const [account] = context.accounts;
  if (account === undefined) return { accounts: [], cursor: context.cursor, more: false };
  const stored = Cursor.safeParse(context.cursor);
  const cursor: z.infer<typeof Cursor> = stored.success
    ? stored.data
    : { readTo: {}, walk: null, card: NO_CARD };
  const { externalId, currency } = account;
  if (cardIsGoing(cursor.card, context.now)) {
    const { payments, card } = await readCard(context, cursor.card, currency, (path, ask) =>
      get(context, path, ask),
    );
    return {
      accounts: [{ externalId, data: { currency, bankPayments: payments } }],
      cursor: { ...cursor, card },
      more: card.going,
    };
  }
  const first = `limit=${PAGE_SIZE}`;
  let walk = cursor.walk ?? {
    feed: 'orders' as FeedName,
    query: first,
    startedAt: context.now.getTime(),
  };
  const orders: ProviderOrder[] = [];
  const cashFlows: ProviderCashFlow[] = [];
  const part = (next: typeof walk | null): HistoryPart => ({
    accounts: [{ externalId, data: { currency, orders, cashFlows } }],
    cursor: { ...cursor, walk: next },
    more: next !== null,
  });

  for (let page = 0; page < PAGES_PER_READ; page += 1) {
    await context.wait(PAGE_PAUSE_MS);
    const feed: Feed = FEEDS[walk.feed];
    const answer = readAnswer(Page, await get(context, `${feed.path}?${walk.query}`), walk.feed);
    const { data: found, times } = feed.read(answer.items, currency);
    orders.push(...(found.orders ?? []));
    cashFlows.push(...(found.cashFlows ?? []));
    // The card's payments are among the withdrawals, or money moved to its pot.
    const last = londonDay(new Date(cursor.readTo[walk.feed] ?? 0));
    if (found.cashFlows?.some((f) => OUT.has(f.kind) && f.date >= last)) {
      cursor.card = { ...cursor.card, moneyOut: true };
    }

    const query = nextQuery(answer.nextPagePath);
    const known = (cursor.readTo[walk.feed] ?? -Infinity) - OVERLAP_MS;
    if (query !== null && times.some((t) => Date.parse(t) >= known)) {
      walk = { ...walk, query };
      continue;
    }
    cursor.readTo[walk.feed] = walk.startedAt;
    const next = FEED_NAMES[FEED_NAMES.indexOf(walk.feed) + 1];
    if (next === undefined) {
      const card = startCard(cursor.card, context.now);
      cursor.card = card ?? cursor.card;
      return { ...part(null), more: card !== null };
    }
    walk = { feed: next, query: first, startedAt: context.now.getTime() };
  }
  return part(walk);
}

export const trading212: Connector = {
  id: ID,
  name: NAME,
  usualType: 'isa_stocks',
  keyPerAccount: true,
  credentials: [
    { key: 'key', label: 'API key', secret: false },
    { key: 'secret', label: 'Secret key', secret: true },
  ],
  steps: [
    'In the Trading 212 app, switch to the account you want to add. The ISA and the Invest account each need their own key. The card belongs to the Invest account.',
    'Open the menu, then Settings, then API, and generate a key.',
    'Turn on account data, portfolio and every history permission. Leave everything that places orders off: Trading 212 does not tell Finance what a key can do, so Finance cannot check this for you.',
    'Copy both keys. The secret key is shown once.',
  ],
  readNow,
  readHistory,
};
