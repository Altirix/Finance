import type { Comparison } from './api/index';
import { addDays, daysBetween } from './dates';
import { decimalToScaled } from './decimal';
import { growthOf, since, type AccountHistory } from './growth';
import { divRound } from './money/rounding';

/*
 * What the same money would be worth in an index fund. docs/benchmark.md explains the rules with
 * an example.
 */

/**
 * The indexes to compare with, each as a fund that follows it. All of them are quoted in pounds or
 * pence in London and keep their dividends, so the price alone is the whole return.
 */
export const BENCHMARKS = {
  all_world: { index: 'FTSE All-World', fund: 'Vanguard FTSE All-World', ticker: 'VWRP' },
  developed_world: { index: 'MSCI World', fund: 'SPDR MSCI World', ticker: 'SWLD' },
  sp500: { index: 'S&P 500', fund: 'Vanguard S&P 500', ticker: 'VUAG' },
  ftse100: { index: 'FTSE 100', fund: 'iShares Core FTSE 100', ticker: 'CUKX' },
} as const;
export type BenchmarkId = keyof typeof BENCHMARKS;
export const BENCHMARK_IDS = Object.keys(BENCHMARKS) as [BenchmarkId, ...BenchmarkId[]];
/** Companies of every size of economy, so it fits a mix of accounts best. */
export const DEFAULT_BENCHMARK: BenchmarkId = 'all_world';

/** How long the last price still counts: long enough for Christmas and Easter closures. */
export const MAX_PRICE_AGE_DAYS = 7;

export interface IndexPrice {
  date: string;
  /** Exact decimal text, above zero. Only its change matters, so pounds and pence both work. */
  price: string;
}

type PriceOn = (day: string) => bigint | null;

/**
 * The last price on or before a day, times 10^18. Prices from before a gap are not used: nobody
 * knows what happened in it, and a comparison needs every day of its time.
 */
function priceFinder(prices: readonly IndexPrice[]): PriceOn {
  const sorted = [...prices].sort((a, b) => (a.date < b.date ? -1 : 1));
  const gap = sorted.findLastIndex((p, i) => {
    const next = sorted[i + 1];
    return next !== undefined && daysBetween(p.date, next.date) > MAX_PRICE_AGE_DAYS;
  });
  const usable = sorted.slice(gap + 1).map((p) => ({ ...p, scaled: decimalToScaled(p.price) }));
  return (day) => {
    const found = usable.findLast((p) => p.date <= day);
    return found === undefined || found.date < addDays(day, -MAX_PRICE_AGE_DAYS)
      ? null
      : found.scaled;
  };
}

/** The recorded values for which the index has a price. Null when there are none. */
function pricedPart(history: AccountHistory, priceOn: PriceOn): AccountHistory | null {
  const days = [history.start, ...history.steps];
  const first = days.findIndex((d) => priceOn(d.date) !== null);
  const start = days[first];
  if (start === undefined) return null;
  return {
    ...history,
    start: { date: start.date, value: start.value },
    // `days` has the start in front, so the step after `days[first]` is `steps[first]`.
    steps: history.steps.slice(first).filter((s) => priceOn(s.date) !== null),
  };
}

const ONE = 10n ** 18n;

/** The same history with the money in the index fund: the start and each payment buy units. */
function inIndex(history: AccountHistory, priceOn: PriceOn): AccountHistory {
  const unitsFor = (amount: number, day: string) => {
    const price = priceOn(day);
    return price === null ? 0n : divRound(BigInt(amount) * ONE * ONE, price, 'halfEven');
  };
  const { start } = history;
  let units = unitsFor(start.value, start.recordedOn ?? start.date);
  let before = start.value;
  let ownBefore = start.value;
  return {
    ...history,
    steps: history.steps.map((step) => {
      for (const { date, amount } of step.moved) units += unitsFor(amount, date);
      const worth = units * (priceOn(step.date) ?? 0n);
      const value = Number(divRound(worth, ONE * ONE, 'halfAwayFromZero'));
      const gain = value - before - step.paidIn - step.bonus;
      // The same payments were at work for the same days; only the value before them differs.
      const capital = step.capital - Math.max(0, ownBefore) + Math.max(0, before);
      before = value;
      ownBefore = step.value;
      return { ...step, value, gain, capital };
    }),
  };
}

/**
 * One or more accounts of one currency beside the same payments in the index, since `from` or
 * since the first day with both a value and a price. Null when there is no such day.
 *
 * Each account is compared up to its own last value, so one that is typed in now and then does not
 * fall behind an index that moves every day.
 */
export function compareWithIndex(
  histories: readonly AccountHistory[],
  prices: readonly IndexPrice[],
  from: string | null = null,
): Comparison | null {
  const priceOn = priceFinder(prices);
  const own = histories.flatMap((history) => {
    const priced = pricedPart(history, priceOn);
    return priced === null ? [] : [since(priced, from)];
  });
  const mine = growthOf(own);
  const index = growthOf(own.map((history) => inIndex(history, priceOn)));
  if (mine === null || index === null) return null;
  const { summary } = mine;
  return {
    summary: {
      from: summary.from,
      to: summary.to,
      value: summary.value,
      indexValue: index.summary.value,
      returned: summary.returned,
      indexReturned: index.summary.returned,
      hasPayments: summary.hasPayments,
    },
    points: mine.points.map(({ date, value }, i) => ({
      date,
      value,
      indexValue: index.points[i]?.value ?? 0,
    })),
  };
}
