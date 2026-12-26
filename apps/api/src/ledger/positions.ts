import { addDays, decimalToScaled, divRound, londonDay, type OrderSide } from '@finance/core';

/* What an account held after each order. No I/O. */

export interface LedgerOrder {
  ref: string;
  instrumentId: string;
  side: OrderSide;
  executedAt: Date;
  quantity: string;
  /** Minor units, fees included. */
  total: number;
}

export interface Position {
  /** Times 10^18, as in core's decimal.ts. */
  quantity: bigint;
  /** Average cost of what is held, in minor units. */
  cost: number;
}

export interface Positions {
  held: Map<string, Position>;
  /** Sold more than was bought, so orders are missing. It stays here once it happened. */
  incomplete: Set<string>;
}

/** Oldest first; on the same moment a buy comes before a sell, as some files give only the day. */
export function inOrder(orders: readonly LedgerOrder[]): LedgerOrder[] {
  return [...orders].sort(
    (a, b) =>
      a.executedAt.getTime() - b.executedAt.getTime() ||
      (a.side === b.side ? (a.ref < b.ref ? -1 : 1) : a.side === 'buy' ? -1 : 1),
  );
}

export const noPositions = (): Positions => ({ held: new Map(), incomplete: new Set() });

function apply(positions: Positions, order: LedgerOrder): void {
  const { held, incomplete } = positions;
  const id = order.instrumentId;
  const before = held.get(id) ?? { quantity: 0n, cost: 0 };
  const moved = decimalToScaled(order.quantity);
  if (order.side === 'buy') {
    held.set(id, { quantity: before.quantity + moved, cost: before.cost + order.total });
    return;
  }
  const quantity = before.quantity - moved;
  if (quantity < 0n) incomplete.add(id);
  if (quantity <= 0n) {
    held.delete(id);
    return;
  }
  // A sale takes its share of the cost with it.
  const sold = divRound(BigInt(before.cost) * moved, before.quantity, 'halfAwayFromZero');
  held.set(id, { quantity, cost: before.cost - Number(sold) });
}

/** Moves `positions` on by the orders up to the end of `day`, and returns the index of the next one. */
export function advance(
  positions: Positions,
  sorted: readonly LedgerOrder[],
  next: number,
  day: string,
): number {
  let at = next;
  for (; at < sorted.length; at += 1) {
    const order = sorted[at] as LedgerOrder;
    if (londonDay(order.executedAt) > day) break;
    apply(positions, order);
  }
  return at;
}

/** Units that came into an account (above zero, times 10^18) or left it on a day. */
export interface UnitMove {
  date: string;
  instrumentId: string;
  change: bigint;
}

export interface PastDay {
  date: string;
  held: ReadonlyMap<string, bigint>;
  /** Null: not known. */
  cash: number | null;
}

/** Off by this little is a provider's rounding, not a missing order. */
const isRounding = (rest: bigint, change: bigint) => (rest < 0n ? -rest : rest) * 1000n <= change;

/**
 * What an account held at the end of each day before `now.date`, back to `from`, oldest first: what
 * it holds now less all that came in later. It ends at the first day with less than nothing of
 * something, because a sale or a split is then missing. When that happens to the cash, a payment or
 * an order is missing, and the cash of no day is known.
 */
export function goBack(
  now: { date: string; held: ReadonlyMap<string, bigint>; cash: number | null },
  units: readonly UnitMove[],
  money: readonly { date: string; amount: number }[],
  from: string,
): PastDay[] {
  const unitsOn = Map.groupBy(units, (m) => m.date);
  const moneyOn = Map.groupBy(money, (m) => m.date);
  const days: PastDay[] = [];
  const held = new Map(now.held);
  let { cash } = now;
  for (let day = now.date; day > from; day = addDays(day, -1)) {
    const changes = new Map<string, bigint>();
    for (const { instrumentId, change } of unitsOn.get(day) ?? []) {
      changes.set(instrumentId, (changes.get(instrumentId) ?? 0n) + change);
    }
    let broken = false;
    for (const [id, change] of changes) {
      const rest = (held.get(id) ?? 0n) - change;
      if (rest === 0n || isRounding(rest, change)) held.delete(id);
      else if (rest < 0n) broken = true;
      else held.set(id, rest);
    }
    if (broken) break;
    if (cash !== null) {
      cash -= (moneyOn.get(day) ?? []).reduce((sum, m) => sum + m.amount, 0);
      if (cash < 0) cash = null;
    }
    days.push({ date: addDays(day, -1), held: new Map(held), cash });
  }
  const known = cash !== null;
  return days.reverse().map((day) => (known ? day : { ...day, cash: null }));
}
