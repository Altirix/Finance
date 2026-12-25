import {
  costFromOrders,
  gainsOfHolding,
  HOME_CURRENCY,
  londonDay,
  normalizeDecimal,
  sumKnown,
  taxableSales,
  type AccountOfHolding,
  type AccountType,
  type DatedOrder,
  type GainsAnswer,
  type HoldingGains,
  type InstrumentDetail,
  type Position,
  type SalesOfHolding,
} from '@finance/core';
import { and, asc, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { Database } from './client';
import { accounts, cashFlows, holdings, holdingValues, instruments, orders } from './schema/index';

/** What is held now, the largest first. A cost the provider does not give comes from the orders. */
export async function listPositions(
  db: Database,
  only: { accountId?: string; instrumentId?: string } = {},
): Promise<Position[]> {
  const wanted: SQL[] = [];
  if (only.accountId !== undefined) wanted.push(eq(holdings.accountId, only.accountId));
  if (only.instrumentId !== undefined) wanted.push(eq(holdings.instrumentId, only.instrumentId));
  const rows = await db
    .select({ held: holdings, instrument: instruments, account: accounts })
    .from(holdings)
    .innerJoin(instruments, eq(instruments.id, holdings.instrumentId))
    .innerJoin(accounts, eq(accounts.id, holdings.accountId))
    .where(and(...wanted))
    .orderBy(sql`${holdings.valueMinor} desc nulls last`, asc(instruments.name), asc(accounts.id));
  const costs = await costsFromOrders(
    db,
    rows.filter((row) => row.held.costMinor === null).map((row) => row.held),
  );
  return rows.map(({ held, instrument, account }) => ({
    instrumentId: instrument.id,
    name: instrument.name,
    symbol: instrument.symbol,
    kind: instrument.kind,
    quantity: normalizeDecimal(held.quantity),
    cost: held.costMinor ?? costs.get(held) ?? null,
    value: held.valueMinor,
    accountId: account.id,
    accountName: account.name,
    currency: account.currency,
  }));
}

type Held = typeof holdings.$inferSelect;

const toDated = (o: typeof orders.$inferSelect): DatedOrder => ({
  side: o.side,
  quantity: o.quantity,
  total: o.totalMinor,
  date: londonDay(o.executedAt),
});

async function costsFromOrders(
  db: Database,
  unknown: readonly Held[],
): Promise<Map<Held, number | null>> {
  if (unknown.length === 0) return new Map();
  const made = await db
    .select()
    .from(orders)
    .where(
      and(
        inArray(
          orders.accountId,
          unknown.map((h) => h.accountId),
        ),
        inArray(
          orders.instrumentId,
          unknown.map((h) => h.instrumentId),
        ),
      ),
    )
    .orderBy(asc(orders.executedAt), asc(orders.ref));
  return new Map(
    unknown.map((h) => {
      const mine = made
        .filter((o) => o.accountId === h.accountId && o.instrumentId === h.instrumentId)
        .map(toDated);
      return [h, costFromOrders(mine, h.quantity)];
    }),
  );
}

/**
 * What was paid for the holding of an account on a day, from the orders of one instrument, oldest
 * first. The cost changes with an order only, so it is worked out once for the days in between.
 */
function costsByDay(made: readonly (typeof orders.$inferSelect)[]) {
  const byAccount = new Map<string, DatedOrder[]>();
  for (const order of made) {
    const mine = byAccount.get(order.accountId);
    if (mine === undefined) byAccount.set(order.accountId, [toDated(order)]);
    else mine.push(toDated(order));
  }
  const known = new Map<string, number | null>();
  return ({ accountId, date, quantity }: { accountId: string; date: string; quantity: string }) => {
    const until = (byAccount.get(accountId) ?? []).filter((o) => o.date <= date);
    const key = `${accountId} ${until.length} ${quantity}`;
    const found = known.get(key);
    if (found !== undefined) return found;
    const cost = costFromOrders(until, quantity);
    known.set(key, cost);
    return cost;
  };
}

const NO_GAINS: HoldingGains = { unrealised: 0, matched: false, years: [] };

/** What gains.ts needs of every holding in one currency, or of one instrument only. */
async function collectHoldings(db: Database, currency: string, instrumentId?: string) {
  const mine = await db
    .select({ id: accounts.id, type: accounts.type })
    .from(accounts)
    .where(eq(accounts.currency, currency));
  const typeOf = new Map(mine.map((a) => [a.id, a.type]));
  const made = await db
    .select()
    .from(orders)
    .where(instrumentId === undefined ? undefined : eq(orders.instrumentId, instrumentId))
    .orderBy(asc(orders.executedAt), asc(orders.ref));
  const paid = await db
    .select()
    .from(cashFlows)
    .where(
      and(
        eq(cashFlows.kind, 'dividend'),
        instrumentId === undefined ? undefined : eq(cashFlows.instrumentId, instrumentId),
      ),
    );
  const positions = await listPositions(db, instrumentId === undefined ? {} : { instrumentId });

  // The accounts that have or had each instrument, with what gains.ts needs of them.
  const found = new Map<string, Map<string, AccountOfHolding & Collected>>();
  const partOf = (instrument: string, accountId: string) => {
    const type = typeOf.get(accountId);
    if (type === undefined) return null;
    const parts = found.get(instrument) ?? new Map<string, AccountOfHolding & Collected>();
    found.set(instrument, parts);
    const part = parts.get(accountId) ?? { type, orders: [], held: null, dividends: [] };
    parts.set(accountId, part);
    return part;
  };
  for (const order of made)
    partOf(order.instrumentId, order.accountId)?.orders.push(toDated(order));
  for (const { instrumentId: instrument, accountId, quantity, cost, value } of positions) {
    const part = partOf(instrument, accountId);
    if (part !== null) part.held = { quantity, cost, value };
  }
  const other: Paid[] = [];
  for (const { accountId, instrumentId: instrument, date, amountMinor: amount } of paid) {
    const type = typeOf.get(accountId);
    if (type === undefined) continue;
    if (instrument === null) other.push({ type, date, amount });
    else partOf(instrument, accountId)?.dividends.push({ date, amount });
  }
  const names =
    found.size === 0
      ? []
      : await db
          .select({ id: instruments.id, name: instruments.name, kind: instruments.kind })
          .from(instruments)
          .where(inArray(instruments.id, [...found.keys()]))
          .orderBy(asc(instruments.name), asc(instruments.id));
  return {
    holdings: names.map((n) => ({ ...n, parts: [...(found.get(n.id)?.values() ?? [])] })),
    other,
  };
}

/** The gains of every holding in one currency, or of one instrument only. */
export async function readGains(
  db: Database,
  currency: string,
  instrumentId?: string,
): Promise<GainsAnswer> {
  const { holdings: found, other } = await collectHoldings(db, currency, instrumentId);
  return {
    holdings: found.map(({ id, name, parts }) => ({
      ...gainsOfHolding(parts),
      instrumentId: id,
      name,
      held: parts.some((p) => p.held !== null),
    })),
    otherDividends: gainsOfHolding(
      other.map(({ type, ...dividend }) => ({
        type,
        orders: [],
        held: null,
        dividends: [dividend],
      })),
    ).years,
  };
}

/** The sales of every holding in one currency that capital gains tax looks at. */
export async function readTaxableSales(db: Database, currency: string): Promise<SalesOfHolding[]> {
  const { holdings: found } = await collectHoldings(db, currency);
  return found.map(({ id, name, kind, parts }) => ({
    ...taxableSales(parts),
    instrumentId: id,
    name,
    instrumentKind: kind,
  }));
}

interface Paid {
  type: AccountType;
  date: string;
  amount: number;
}
/** The lists of an `AccountOfHolding` while they are filled. */
interface Collected {
  orders: DatedOrder[];
  dividends: Omit<Paid, 'type'>[];
}

/** One fund, share or coin across the accounts. Null when there is no such instrument. */
export async function readInstrument(db: Database, id: string): Promise<InstrumentDetail | null> {
  const [instrument] = await db.select().from(instruments).where(eq(instruments.id, id));
  if (instrument === undefined) return null;
  const kept = await db
    .select({ row: holdingValues, account: accounts })
    .from(holdingValues)
    .innerJoin(accounts, eq(accounts.id, holdingValues.accountId))
    .where(eq(holdingValues.instrumentId, id))
    .orderBy(asc(holdingValues.date));
  const made = await db
    .select({ order: orders, account: accounts })
    .from(orders)
    .innerJoin(accounts, eq(accounts.id, orders.accountId))
    .where(eq(orders.instrumentId, id))
    .orderBy(desc(orders.executedAt), desc(orders.ref));
  const positions = await listPositions(db, { instrumentId: id });

  // Amounts in two currencies cannot be added up.
  const used = [
    ...positions.map((p) => p.currency),
    ...[...kept, ...made].map((r) => r.account.currency),
  ];
  const currency = used.includes(HOME_CURRENCY) ? HOME_CURRENCY : (used[0] ?? HOME_CURRENCY);
  const costOn = costsByDay(made.map((m) => m.order).reverse());
  const mine = kept
    .filter((k) => k.account.currency === currency)
    .map(({ row }) => ({ ...row, costMinor: row.costMinor ?? costOn(row) }));
  return {
    name: instrument.name,
    symbol: instrument.symbol,
    currency,
    positions: positions.filter((p) => p.currency === currency),
    history: await holdingHistory(db, mine),
    orders: made
      .filter((m) => m.account.currency === currency)
      .map(({ order, account }) => ({
        id: order.id,
        accountName: account.name,
        side: order.side,
        date: londonDay(order.executedAt),
        quantity: normalizeDecimal(order.quantity),
        unitPrice: normalizeDecimal(order.unitPrice),
        priceCurrency: order.priceCurrency,
        total: order.totalMinor,
      })),
    gains: (await readGains(db, currency, id)).holdings[0] ?? NO_GAINS,
  };
}

/**
 * Value and cost of all accounts together for each day one of them was read. An account keeps its
 * last known amounts until its next read; a read without the instrument means it was sold.
 */
async function holdingHistory(
  db: Database,
  rows: readonly (typeof holdingValues.$inferSelect)[],
): Promise<InstrumentDetail['history']> {
  const ids = [...new Set(rows.map((r) => r.accountId))];
  if (ids.length === 0) return [];
  const reads = await db
    .selectDistinct({ accountId: holdingValues.accountId, date: holdingValues.date })
    .from(holdingValues)
    .where(inArray(holdingValues.accountId, ids));
  // A read that found nothing at all left no row, only the day on the account.
  const last = await db
    .select({ accountId: accounts.id, date: accounts.holdingsOn })
    .from(accounts)
    .where(inArray(accounts.id, ids));
  const readOn = new Set([...reads, ...last].map((r) => `${r.accountId} ${r.date}`));
  const rowOn = new Map(rows.map((r) => [`${r.accountId} ${r.date}`, r]));
  const first = rows[0]?.date ?? '';
  const days = [...new Set([...reads, ...last].flatMap((r) => r.date ?? []))]
    .filter((date) => date >= first)
    .sort();
  const now = new Map<string, { value: number; cost: number | null }>();
  const history = days.map((date) => {
    for (const id of ids) {
      const row = rowOn.get(`${id} ${date}`);
      if (row !== undefined) {
        // No value on this day: the last known one stays.
        if (row.valueMinor !== null) now.set(id, { value: row.valueMinor, cost: row.costMinor });
      } else if (readOn.has(`${id} ${date}`)) now.delete(id);
    }
    const parts = [...now.values()];
    return {
      date,
      value: parts.reduce((total, p) => total + p.value, 0),
      cost: sumKnown(parts.map((p) => p.cost)),
    };
  });
  // Days before the first known value, and after everything was sold, say nothing new.
  const from = history.findIndex((h) => h.value !== 0);
  const to = history.findLastIndex((h) => h.value !== 0);
  return from === -1 ? [] : history.slice(from, to + 2);
}
