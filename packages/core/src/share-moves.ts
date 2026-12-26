import { daysBetween } from './dates';
import { decimalToScaled, scaledToDecimal } from './decimal';
import type { ShareMoveKind } from './ledger';
import { averageCost, type DatedOrder } from './matching';
import { divRound } from './money/rounding';

/*
 * Units that came or went without money: a share split, or a merger that swaps one company's
 * shares for another's. What was paid does not change with either. docs/gains.md has the rules.
 */

export interface ShareMove {
  instrumentId: string;
  /** The London day. */
  date: string;
  /** Exact decimal text: above zero came in, below zero went out. */
  quantity: string;
  kind: ShareMoveKind;
}

export type OrderOfInstrument = DatedOrder & { instrumentId: string };

/** The two sides of a swap can be booked this many days apart. */
const SWAP_DAYS = 14;

/** `gone` units of one holding became `came` units of another, or of the same one. */
interface Change {
  date: string;
  from: string;
  to: string;
  gone: bigint;
  came: bigint;
}

const isIn = (move: ShareMove) => !move.quantity.startsWith('-');
const unitsOf = (moves: readonly ShareMove[]) =>
  moves.reduce((sum, m) => sum + decimalToScaled(m.quantity), 0n);

/**
 * Finds the two sides of each swap. Only one holding out and one in within a few days are surely
 * the two sides of one swap: anything else stays out, and the cost unknown.
 */
function swapsOf(moves: readonly ShareMove[]): Change[] {
  const near = (move: ShareMove) =>
    moves.filter((m) => Math.abs(daysBetween(move.date, m.date)) <= SWAP_DAYS);
  const changes: Change[] = [];
  const done = new Set<ShareMove>();
  for (const move of moves) {
    if (done.has(move)) continue;
    const together = near(move);
    const gone = together.filter((m) => !isIn(m));
    const came = together.filter(isIn);
    const [from, ...otherFrom] = new Set(gone.map((m) => m.instrumentId));
    const [to, ...otherTo] = new Set(came.map((m) => m.instrumentId));
    if (from === undefined || to === undefined || otherFrom.length + otherTo.length > 0) continue;
    // One that also stands near a further move could belong to that one.
    if (together.some((m) => near(m).some((n) => !together.includes(n)))) continue;
    for (const m of together) done.add(m);
    changes.push({ date: move.date, from, to, gone: -unitsOf(gone), came: unitsOf(came) });
  }
  return changes;
}

const splitOf = (move: ShareMove): Change => ({
  date: move.date,
  from: move.instrumentId,
  to: move.instrumentId,
  gone: 0n,
  came: unitsOf([move]),
});

/** Units that moved, as an order that `averageCost` and `hmrcMatching` know is none. */
const movedOrder = (date: string, units: bigint, cost: number): DatedOrder => ({
  moved: true,
  side: units > 0n ? 'buy' : 'sell',
  date,
  quantity: scaledToDecimal(units > 0n ? units : -units),
  total: cost,
});

/**
 * The orders of one account by instrument, with the units that moved among them. Orders come
 * oldest first. A split changes the units and not the cost; a swap takes the average cost along
 * to the new holding. A move that cannot be explained is left out, so the orders do not add up to
 * what is held and the cost stays unknown.
 */
export function withShareMoves(
  orders: readonly OrderOfInstrument[],
  moves: readonly ShareMove[],
): Map<string, DatedOrder[]> {
  const found = new Map<string, DatedOrder[]>();
  const add = (instrumentId: string, order: DatedOrder) => {
    const mine = found.get(instrumentId);
    if (mine === undefined) found.set(instrumentId, [order]);
    else mine.push(order);
  };
  let next = 0;
  /** The orders before a day: units move before the market opens. */
  const addBefore = (day: string | null) => {
    for (; next < orders.length; next += 1) {
      const { instrumentId, ...order } = orders[next] as OrderOfInstrument;
      if (day !== null && order.date >= day) break;
      add(instrumentId, order);
    }
  };

  const oldestFirst = [...moves].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const changes = [
    ...oldestFirst.filter((m) => m.kind === 'split').map(splitOf),
    ...swapsOf(oldestFirst.filter((m) => m.kind === 'swap')),
  ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  for (const { date, from, to, gone, came } of changes) {
    addBefore(date);
    if (from === to) {
      if (came !== gone) add(to, movedOrder(date, came - gone, 0));
      continue;
    }
    const pool = averageCost(found.get(from) ?? []);
    if (pool === null || gone > pool.quantity) continue;
    const cost = Number(divRound(BigInt(pool.cost) * gone, pool.quantity, 'halfAwayFromZero'));
    add(from, movedOrder(date, -gone, cost));
    add(to, movedOrder(date, came, cost));
  }
  addBefore(null);
  return found;
}
