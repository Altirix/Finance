import {
  addDays,
  currencyExponent,
  decimalToScaled,
  divRound,
  MAX_PRICE_AGE_DAYS,
} from '@finance/core';

/* Prices and exchange rates by day, and what a quantity is worth. No I/O. */

/** Reads the newest entry on or before a day. Days must be asked for in rising order. */
export class Series<T extends { date: string }> {
  private at = -1;
  /** `entries` oldest first. */
  constructor(private readonly entries: readonly T[]) {}

  on(day: string, maxAgeDays = Number.POSITIVE_INFINITY): T | null {
    while ((this.entries[this.at + 1]?.date ?? '9') <= day) this.at += 1;
    const entry = this.entries[this.at];
    if (entry === undefined) return null;
    return maxAgeDays !== Number.POSITIVE_INFINITY && entry.date < addDays(day, -maxAgeDays)
      ? null
      : entry;
  }
}

const ONE = 10n ** 18n;

/**
 * `quantity` (times 10^18) at `price`, in minor units of `currency`. The rates say how much of a
 * currency one pound buys; null is a rate that is not known.
 */
export function worth(
  quantity: bigint,
  price: { price: string; currency: string },
  currency: string,
  perPound: (currency: string) => string | null,
): number | null {
  const scale = 10n ** BigInt(currencyExponent(currency));
  let numerator = quantity * decimalToScaled(price.price) * scale;
  let denominator = ONE * ONE;
  if (price.currency !== currency) {
    const from = perPound(price.currency);
    const to = perPound(currency);
    if (from === null || to === null) return null;
    numerator *= decimalToScaled(to);
    denominator *= decimalToScaled(from);
  }
  return Number(divRound(numerator, denominator, 'halfAwayFromZero'));
}

/** `rows` by a key, each list in the order it came. */
export function seriesBy<T extends { date: string }>(rows: readonly T[], key: (row: T) => string) {
  return new Map([...Map.groupBy(rows, key)].map(([k, list]) => [k, new Series(list)]));
}

/** How much of a currency one pound bought on a day, for `worth`. */
export const ratesOn =
  (rates: ReadonlyMap<string, Series<{ date: string; perPound: string }>>, day: string) =>
  (currency: string): string | null =>
    currency === 'GBP' ? '1' : (rates.get(currency)?.on(day, MAX_PRICE_AGE_DAYS)?.perPound ?? null);
