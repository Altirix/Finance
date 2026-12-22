import { decimalToScaled, divRound, londonDay, type OrderSide } from '@finance/core';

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
