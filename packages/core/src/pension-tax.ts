/*
 * Income Tax on what comes out of a pension, for the forecast. docs/forecast.md has the rules and
 * their sources. These are estimates over decades, so the sums use plain numbers, not whole pence.
 */

/** A band goes on until the next one starts. */
export interface TaxStep {
  from: number;
  /** The tax on each further pound: 0.2 is 20%. */
  rate: number;
}

/** A part of each withdrawal is free of tax, */
const TAX_FREE_SHARE = 0.25;
/** until this much has been, in pence. */
export const LUMP_SUM_ALLOWANCE = 268_275_00;

/** From £100,000 each £2 also takes away £1 of the Personal Allowance, until none is left. */
const TAPER_FROM = 100_000_00;
const TAPER_TO = 125_140_00;

/** A year's income in 2026/27, in pence, and the tax from there on. */
const STEPS: Readonly<Record<'uk' | 'scotland', readonly TaxStep[]>> = {
  uk: [
    { from: 12_570_00, rate: 0.2 },
    { from: 50_270_00, rate: 0.4 },
    { from: TAPER_FROM, rate: 0.6 },
    { from: TAPER_TO, rate: 0.45 },
  ],
  scotland: [
    { from: 12_570_00, rate: 0.19 },
    { from: 16_537_00, rate: 0.2 },
    { from: 29_526_00, rate: 0.21 },
    { from: 43_662_00, rate: 0.42 },
    { from: 75_000_00, rate: 0.45 },
    { from: TAPER_FROM, rate: 0.675 },
    { from: TAPER_TO, rate: 0.48 },
  ],
};

/** The bands stay as they are until this day, while prices rise. */
export const BANDS_FROZEN_UNTIL = '2031-04-06';
/** A year: what the Bank of England aims for. */
const INFLATION = 0.02;

/** The bands for a year's income, in today's money, once they have been frozen for the months. */
export function taxSteps(scottish: boolean, monthsFrozen: number): TaxStep[] {
  const worth = (1 + INFLATION) ** (-Math.max(0, monthsFrozen) / 12);
  return STEPS[scottish ? 'scotland' : 'uk'].map((s) => ({ ...s, from: s.from * worth }));
}

export const monthlySteps = (yearly: readonly TaxStep[]): TaxStep[] =>
  yearly.map((s) => ({ ...s, from: s.from / 12 }));

/** The tax on an income. */
export function incomeTax(income: number, steps: readonly TaxStep[]): number {
  return steps.reduce((tax, { from, rate }, i) => {
    const to = Math.min(income, steps[i + 1]?.from ?? Infinity);
    return tax + Math.max(0, to - from) * rate;
  }, 0);
}

/** What has to come out of a pension to have `net` left, on top of other taxed income. */
export function pensionNeeded(
  net: number,
  otherIncome: number,
  taxFreeLeft: number,
  steps: readonly TaxStep[],
): number {
  const taxed = taxedShare(taxFreeLeft);
  let left = net;
  let income = otherIncome;
  let out = 0;
  let rate = 0;
  for (const next of steps) {
    // What this band can still give, after its tax.
    const most = (Math.max(0, next.from - income) / taxed) * (1 - taxed * rate);
    if (left <= most) break;
    left -= most;
    out += Math.max(0, next.from - income) / taxed;
    income = Math.max(income, next.from);
    rate = next.rate;
  }
  return out + left / (1 - taxed * rate);
}

/** How much of a withdrawal is taxed, while there is some of the allowance left or after it. */
export const taxedShare = (taxFreeLeft: number): number =>
  taxFreeLeft > 0 ? 1 - TAX_FREE_SHARE : 1;
