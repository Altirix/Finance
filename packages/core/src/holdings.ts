import { decimalToScaled } from './decimal';
import type { OrderSide } from './ledger';
import { divRound } from './money/rounding';

export interface OrderForCost {
  side: OrderSide;
  quantity: string;
  /** Minor units, fees included. */
  total: number;
}

/**
 * What was paid for the quantity held, from every order of it, oldest first. A sale takes away the
 * average cost of what it sold. Null when the orders do not add up to exactly what is held: some
 * are missing, so the cost is not known.
 */
export function costFromOrders(orders: readonly OrderForCost[], held: string): number | null {
  let quantity = 0n;
  let cost = 0n;
  for (const order of orders) {
    const moved = decimalToScaled(order.quantity);
    if (order.side === 'buy') {
      quantity += moved;
      cost += BigInt(order.total);
    } else {
      if (moved > quantity) return null;
      cost -= divRound(cost * moved, quantity, 'halfAwayFromZero');
      quantity -= moved;
    }
  }
  return quantity > 0n && quantity === decimalToScaled(held) ? Number(cost) : null;
}

/** A sum that is unknown as soon as one part is. */
export const sumKnown = (amounts: readonly (number | null)[]): number | null =>
  amounts.reduce<number | null>(
    (sum, amount) => (sum === null || amount === null ? null : sum + amount),
    0,
  );

/** The gain on what is held now: in money, and as a part of its cost (0.05 is 5%). */
export function holdingGain(held: {
  cost: number | null;
  value: number | null;
}): { gain: number; returned: number | null } | null {
  if (held.cost === null || held.value === null) return null;
  const gain = held.value - held.cost;
  return { gain, returned: held.cost > 0 ? gain / held.cost : null };
}
