import { isSheltered } from './accounts';
import { allowance, limitsOf, type Allowance } from './allowances';
import { summarizeIncome, type IncomeAccount, type IncomeFlow, type IncomeSummary } from './income';
import type { TaxBand } from './interest';
import { estimateTax, type TaxEstimate } from './tax-estimate';

/*
 * Dividends that can be taxed, against the dividend allowance. Amounts are pence.
 * docs/allowances.md explains the rules and where they come from.
 */

/** From the tax year on, in hundredths of a percent. Newest first. Add a line when they change. */
const RATES: readonly { from: number; rates: Readonly<Record<TaxBand, number>> }[] = [
  { from: 2026, rates: { basic: 1075, higher: 3575, additional: 3935 } },
  { from: 2022, rates: { basic: 875, higher: 3375, additional: 3935 } },
  { from: 0, rates: { basic: 750, higher: 3250, additional: 3810 } },
];

export interface DividendSummary extends IncomeSummary {
  allowance: Allowance;
  /** Null: the person has not given their tax band. */
  tax: TaxEstimate | null;
}

/** Adds up the dividends of one tax year outside ISAs and pensions. */
export function summarizeDividends(
  year: number,
  accounts: readonly IncomeAccount[],
  flows: readonly IncomeFlow[],
  band: TaxBand | null,
): DividendSummary {
  const income = summarizeIncome(
    year,
    accounts.filter((a) => !isSheltered(a.type)),
    flows.filter((f) => f.kind === 'dividend'),
  );
  const measured = allowance(limitsOf(year).limits.dividends, Math.max(0, income.total));
  const rates = RATES.find((r) => year >= r.from)?.rates;
  return {
    ...income,
    allowance: measured,
    tax:
      band === null || rates === undefined
        ? null
        : estimateTax([{ rate: rates[band], taxable: measured.used - measured.limit }]),
  };
}
