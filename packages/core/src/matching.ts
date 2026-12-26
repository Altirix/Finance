import { daysBetween } from './dates';
import { decimalToScaled, scaledToDecimal } from './decimal';
import type { OrderSide } from './ledger';
import { divRound } from './money/rounding';

/*
 * What the units sold had cost, worked out from orders in two ways. docs/gains.md explains when
 * each is used. Quantities are the scaled integers of decimal.ts.
 */

export interface OrderForCost {
  side: OrderSide;
  quantity: string;
  /** Minor units, fees included. */
  total: number;
}

export interface DatedOrder extends OrderForCost {
  /** The London day. */
  date: string;
  /** Units that came or went without money (share-moves.ts). `total` is the cost they take along. */
  moved?: true;
}

export interface Sale {
  date: string;
  /** Exact decimal text. HMRC takes all sales of a day as one. */
  quantity: string;
  /** What the sale brought in, after fees. */
  proceeds: number;
  cost: number;
}

/** The sales, and what is left after all orders. */
export interface Matched {
  quantity: bigint;
  cost: number;
  sales: Sale[];
}

/** Some units with what was paid or received for them. */
interface Lot {
  quantity: bigint;
  amount: bigint;
}

/** Takes units out of a lot with their share of its amount. The last ones take all that is left. */
function take(lot: Lot, quantity: bigint): bigint {
  const amount = divRound(lot.amount * quantity, lot.quantity, 'halfAwayFromZero');
  lot.quantity -= quantity;
  lot.amount -= amount;
  return amount;
}

/** Adds units that moved, or takes them out. False when the pool does not have them or their cost. */
function move(pool: Lot, { side, quantity: text, total }: DatedOrder): boolean {
  const sign = side === 'buy' ? 1n : -1n;
  pool.quantity += sign * decimalToScaled(text);
  pool.amount += sign * BigInt(total);
  return pool.quantity >= 0n && pool.amount >= 0n && (pool.quantity > 0n || pool.amount === 0n);
}

/**
 * Each sale takes the average cost of what was held just before it. Orders come oldest first. Null
 * when more is sold than was bought: orders are missing.
 */
export function averageCost(orders: readonly DatedOrder[]): Matched | null {
  const pool: Lot = { quantity: 0n, amount: 0n };
  const sales: Sale[] = [];
  for (const order of orders) {
    if (order.moved) {
      if (!move(pool, order)) return null;
      continue;
    }
    const { side, quantity: text, total, date } = order;
    const quantity = decimalToScaled(text);
    if (side === 'buy') {
      pool.quantity += quantity;
      pool.amount += BigInt(total);
    } else {
      if (quantity > pool.quantity) return null;
      sales.push({ date, quantity: text, proceeds: total, cost: Number(take(pool, quantity)) });
    }
  }
  return { quantity: pool.quantity, cost: Number(pool.amount), sales };
}

/** How long after a sale a purchase is still matched with it. */
const DAYS_AFTER = 30;

interface Day {
  date: string;
  bought: Lot;
  /** `quantity` is what is not matched yet, `all` what was sold. */
  sold: { quantity: bigint; all: bigint; proceeds: number; cost: bigint };
  moves: DatedOrder[];
}

/**
 * HMRC's rules for shares and coins outside ISAs and pensions (HS284, CG51560, CRYPTO22200). All
 * orders of a day are one purchase and one sale. A sale is matched with purchases of the same day,
 * then with those of the next 30 days, the earliest sale first, then with the average cost of the
 * rest (the section 104 holding). Null when units sold have no purchase: orders are missing.
 *
 * Units that moved are no purchase or sale: they change the section 104 holding only. Null when
 * they moved between a sale and a purchase it is matched with, because those units differ.
 */
export function hmrcMatching(orders: readonly DatedOrder[]): Matched | null {
  const byDate = new Map<string, Day>();
  for (const order of orders) {
    const { side, quantity: text, total, date } = order;
    const day = byDate.get(date) ?? {
      date,
      bought: { quantity: 0n, amount: 0n },
      sold: { quantity: 0n, all: 0n, proceeds: 0, cost: 0n },
      moves: [],
    };
    byDate.set(date, day);
    if (order.moved) day.moves.push(order);
    else if (side === 'buy') {
      day.bought.quantity += decimalToScaled(text);
      day.bought.amount += BigInt(total);
    } else {
      day.sold.quantity += decimalToScaled(text);
      day.sold.all += decimalToScaled(text);
      day.sold.proceeds += total;
    }
  }
  const days = [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
  const sales = days.filter((day) => day.sold.quantity > 0n);

  const movedBetween = (sale: Day, purchase: Day) =>
    days.some((d) => d.moves.length > 0 && d.date > sale.date && d.date <= purchase.date);
  /** False when there is nothing to match. */
  const match = ({ sold }: Day, { bought }: Day): boolean => {
    const quantity = sold.quantity < bought.quantity ? sold.quantity : bought.quantity;
    if (quantity === 0n) return false;
    sold.cost += take(bought, quantity);
    sold.quantity -= quantity;
    return true;
  };
  // Every day's own purchases go first, so an earlier sale cannot take them.
  for (const day of sales) match(day, day);
  for (const sale of sales) {
    for (const day of days) {
      const after = daysBetween(sale.date, day.date);
      if (after <= 0 || after > DAYS_AFTER) continue;
      if (match(sale, day) && movedBetween(sale, day)) return null;
    }
  }
  const pool: Lot = { quantity: 0n, amount: 0n };
  for (const { bought, sold, moves } of days) {
    if (!moves.every((order) => move(pool, order))) return null;
    pool.quantity += bought.quantity;
    pool.amount += bought.amount;
    if (sold.quantity > pool.quantity) return null;
    if (sold.quantity > 0n) sold.cost += take(pool, sold.quantity);
  }
  return {
    quantity: pool.quantity,
    cost: Number(pool.amount),
    sales: sales.map(({ date, sold }) => ({
      date,
      quantity: scaledToDecimal(sold.all),
      proceeds: sold.proceeds,
      cost: Number(sold.cost),
    })),
  };
}
