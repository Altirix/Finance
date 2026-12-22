import { divRound } from './money/rounding';

/** What tax on an amount above an allowance would be. An estimate: income decides the real rate. */
export interface TaxEstimate {
  amount: number;
  /** Rates are in hundredths of a percent: 1075 is 10.75%. Only parts above zero are here. */
  parts: { rate: number; taxable: number }[];
}

const HUNDREDTHS = 10_000n;

export function estimateTax(parts: TaxEstimate['parts']): TaxEstimate {
  const taxed = parts.filter((p) => p.taxable > 0);
  const owed = taxed.reduce((sum, p) => sum + BigInt(p.taxable) * BigInt(p.rate), 0n);
  return { amount: Number(divRound(owed, HUNDREDTHS, 'halfAwayFromZero')), parts: taxed };
}
