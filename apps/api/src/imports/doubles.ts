import { daysBetween, decimalToScaled, londonDay } from '@finance/core';
import { and, eq, inArray } from 'drizzle-orm';
import type { Database } from '../db/client';
import { chunks, hasDataFrom } from '../db/record';
import { cashFlows, orders, shareMoves } from '../db/schema/index';

/*
 * What a file and a connection both say about an account. They give one order two refs, so it is
 * found by what it is. The connection's stays. docs/connections.md, "Missing history".
 */

/** A trade day in one can be the settlement day in the other. */
const ORDER_DAYS = 5;
/** The two can book a merger this far apart. */
const SWAP_DAYS = 14;

/** Units that came in (above zero, times 10^18) or went out. */
interface UnitRow {
  ref: string;
  isMove: boolean;
  instrumentId: string;
  date: string;
  change: bigint;
}

/** The rows of `mine` that `theirs` has too. Each of theirs stands for one, the nearest first. */
export function findDoubles(mine: readonly UnitRow[], theirs: readonly UnitRow[]): Set<UnitRow> {
  const pairs = mine.flatMap((a) =>
    theirs.flatMap((b) => {
      const days = Math.abs(daysBetween(a.date, b.date));
      const fits =
        a.instrumentId === b.instrumentId &&
        a.change === b.change &&
        days <= (a.isMove || b.isMove ? SWAP_DAYS : ORDER_DAYS);
      return fits ? [{ a, b, days }] : [];
    }),
  );
  const found = new Set<UnitRow>();
  const used = new Set<UnitRow>();
  for (const { a, b } of pairs.sort((x, y) => x.days - y.days)) {
    if (found.has(a) || used.has(b)) continue;
    found.add(a);
    used.add(b);
  }
  return found;
}

/** The cash flow that a file reader adds to a holding that was moved in or out. */
const transferOf = (orderRef: string) => `${orderRef}|transfer`;

/**
 * Takes out what files gave and the connection of the account gives too: each order that is the
 * same, and every payment from the connection's first one on, because its list has them all.
 */
export async function dropDoubles(db: Database, accountId: string): Promise<void> {
  if (!(await hasDataFrom(db, accountId, 'file'))) return;
  const made = await db.select().from(orders).where(eq(orders.accountId, accountId));
  const moved = await db.select().from(shareMoves).where(eq(shareMoves.accountId, accountId));
  const flows = await db.select().from(cashFlows).where(eq(cashFlows.accountId, accountId));
  const unitsFrom = (source: 'file' | 'connection'): UnitRow[] => [
    ...made
      .filter((o) => o.source === source)
      .map(({ ref, instrumentId, executedAt, side, quantity }) => ({
        ref,
        isMove: false,
        instrumentId,
        date: londonDay(executedAt),
        change: decimalToScaled(quantity) * (side === 'buy' ? 1n : -1n),
      })),
    ...moved
      .filter((m) => m.source === source)
      .map(({ ref, instrumentId, date, quantity }) => ({
        ref,
        isMove: true,
        instrumentId,
        date,
        change: decimalToScaled(quantity),
      })),
  ];
  const doubles = [...findDoubles(unitsFrom('file'), unitsFrom('connection'))];
  const orderRefs = doubles.filter((d) => !d.isMove).map((d) => d.ref);
  const moveRefs = doubles.filter((d) => d.isMove).map((d) => d.ref);

  const [since] = flows
    .filter((f) => f.source === 'connection')
    .map((f) => f.date)
    .sort();
  const transfers = new Set(made.map((o) => transferOf(o.ref)));
  const goneTransfers = new Set(orderRefs.map(transferOf));
  const flowRefs = flows
    .filter((f) => f.source === 'file')
    // The transfer of a holding goes or stays with its order.
    .filter((f) =>
      transfers.has(f.ref) ? goneTransfers.has(f.ref) : since !== undefined && f.date >= since,
    )
    .map((f) => f.ref);

  for (const [table, refs] of [
    [orders, orderRefs],
    [shareMoves, moveRefs],
    [cashFlows, flowRefs],
  ] as const) {
    for (const part of chunks(refs)) {
      await db.delete(table).where(and(eq(table.accountId, accountId), inArray(table.ref, part)));
    }
  }
}
