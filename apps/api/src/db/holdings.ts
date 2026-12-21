import {
  costFromOrders,
  HOME_CURRENCY,
  londonDay,
  normalizeDecimal,
  sumKnown,
  type InstrumentDetail,
  type Position,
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
        .map((o) => ({ side: o.side, quantity: o.quantity, total: o.totalMinor }));
      return [h, costFromOrders(mine, h.quantity)];
    }),
  );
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
  const paid = await db
    .select({ amount: cashFlows.amountMinor, currency: accounts.currency })
    .from(cashFlows)
    .innerJoin(accounts, eq(accounts.id, cashFlows.accountId))
    .where(and(eq(cashFlows.instrumentId, id), eq(cashFlows.kind, 'dividend')));
  const positions = await listPositions(db, { instrumentId: id });

  // Amounts in two currencies cannot be added up.
  const used = [
    ...positions.map((p) => p.currency),
    ...[...kept, ...made].map((r) => r.account.currency),
  ];
  const currency = used.includes(HOME_CURRENCY) ? HOME_CURRENCY : (used[0] ?? HOME_CURRENCY);
  const mine = kept.filter((k) => k.account.currency === currency).map((k) => k.row);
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
    dividends: paid
      .filter((p) => p.currency === currency)
      .reduce((total, p) => total + p.amount, 0),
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
