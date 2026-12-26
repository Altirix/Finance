import { isSheltered, type AccountType } from './accounts';
import { taxYearOf } from './allowances';
import type { HoldingGains, YearGains } from './api/index';
import { decimalToScaled } from './decimal';
import { sumKnown } from './holdings';
import { averageCost, hmrcMatching, type DatedOrder, type Matched, type Sale } from './matching';

/*
 * The gain on one fund, share or coin in three parts: made by selling (realised), on what is still
 * held (unrealised) and paid out (dividends). docs/gains.md has the rules and an example.
 */

export interface AccountOfHolding {
  type: AccountType;
  /** Oldest first. */
  orders: readonly DatedOrder[];
  /** What it holds now; null when nothing. */
  held: { quantity: string; cost: number | null; value: number | null } | null;
  dividends: readonly { date: string; amount: number }[];
}

interface Pool {
  sheltered: boolean;
  orders: readonly DatedOrder[];
  /** The average cost of what is left, as the providers work it out: each account on its own. */
  averageLeft: number | null;
  held: readonly AccountOfHolding['held'][];
}

/** The tax rules see everything outside ISAs and pensions as one holding, whoever keeps it. */
function taxablePool(accounts: readonly AccountOfHolding[]): Pool {
  const taxable = accounts.filter((a) => !isSheltered(a.type));
  const orders = taxable
    .flatMap((a) => a.orders)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const held = taxable.map((a) => a.held);
  // Units that moved between the accounts are bought in one and sold in another: then only the
  // orders of all of them together add up.
  const averageLeft =
    sumKnown(taxable.map((a) => averageOf(a.orders, [a.held])?.cost ?? null)) ??
    averageOf(orders, held)?.cost ??
    null;
  return { sheltered: false, orders, averageLeft, held };
}

/** Orders that do not lead to what is held now are not all of them, so no cost can be trusted. */
function ifComplete(found: Matched | null, held: Pool['held']): Matched | null {
  const quantity = held.reduce((sum, h) => sum + decimalToScaled(h?.quantity ?? '0'), 0n);
  return found?.quantity === quantity ? found : null;
}

const averageOf = (orders: readonly DatedOrder[], held: Pool['held']) =>
  ifComplete(averageCost(orders), held);

const salesIn = (orders: readonly DatedOrder[]) =>
  orders.filter((o) => o.side === 'sell' && !o.moved);

export interface TaxableSales {
  sales: Sale[];
  /** Sales whose cost is not known, because orders are missing. Then `sales` is empty. */
  unknown: DatedOrder[];
}

/** Each sale of one holding outside ISAs and pensions, as HMRC matches it. */
export function taxableSales(accounts: readonly AccountOfHolding[]): TaxableSales {
  const { orders, held } = taxablePool(accounts);
  const found = ifComplete(hmrcMatching(orders), held);
  return found === null
    ? { sales: [], unknown: salesIn(orders) }
    : { sales: found.sales, unknown: [] };
}

export function gainsOfHolding(accounts: readonly AccountOfHolding[]): HoldingGains {
  const pools: Pool[] = [
    ...accounts
      .filter((a) => isSheltered(a.type))
      .map((a) => ({
        sheltered: true,
        orders: a.orders,
        averageLeft: averageOf(a.orders, [a.held])?.cost ?? null,
        held: [a.held],
      })),
    taxablePool(accounts),
  ];

  const years = new Map<string, YearGains>();
  const yearOf = (date: string, sheltered: boolean): YearGains => {
    const year = taxYearOf(date);
    const key = `${year} ${sheltered}`;
    const found = years.get(key) ?? {
      year,
      sheltered,
      realised: 0,
      proceeds: 0,
      dividends: 0,
      unknownSales: 0,
    };
    years.set(key, found);
    return found;
  };

  let unrealised: number | null = 0;
  let matched = false;
  for (const { sheltered, orders, averageLeft, held } of pools) {
    const used = sheltered ? averageOf(orders, held) : ifComplete(hmrcMatching(orders), held);
    for (const sale of used?.sales ?? []) {
      const year = yearOf(sale.date, sheltered);
      year.realised += sale.proceeds - sale.cost;
      year.proceeds += sale.proceeds;
    }
    if (used === null) {
      for (const order of salesIn(orders)) {
        const year = yearOf(order.date, sheltered);
        year.unknownSales += 1;
        year.proceeds += order.total;
      }
    }
    for (const h of held) {
      if (h === null) continue;
      unrealised =
        unrealised === null || h.cost === null || h.value === null
          ? null
          : unrealised + h.value - h.cost;
    }
    // The tax rules moved cost between what was sold and what is left. The provider's own cost is
    // the average one, so the same amount has to move here.
    const moved = used === null || averageLeft === null ? 0 : used.cost - averageLeft;
    if (moved !== 0) {
      matched = true;
      if (unrealised !== null) unrealised -= moved;
    }
  }
  for (const account of accounts) {
    for (const paid of account.dividends) {
      yearOf(paid.date, isSheltered(account.type)).dividends += paid.amount;
    }
  }
  return {
    unrealised: accounts.some((a) => a.held !== null) ? unrealised : 0,
    matched,
    years: [...years.values()].sort(
      (a, b) => b.year - a.year || Number(a.sheltered) - Number(b.sheltered),
    ),
  };
}

/** The years of several holdings added up, for all of them or one side of the tax line. */
export function sumYears(years: readonly YearGains[]): Omit<YearGains, 'year' | 'sheltered'> {
  const sum = { realised: 0, proceeds: 0, dividends: 0, unknownSales: 0 };
  for (const year of years) {
    sum.realised += year.realised;
    sum.proceeds += year.proceeds;
    sum.dividends += year.dividends;
    sum.unknownSales += year.unknownSales;
  }
  return sum;
}
