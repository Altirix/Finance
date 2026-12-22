import { hasTaxableInterest } from './accounts';
import { allowance, type Allowance } from './allowances';
import { summarizeIncome, type IncomeAccount, type IncomeFlow, type IncomeSummary } from './income';

/*
 * Interest that can be taxed, against the personal savings allowance. Amounts are pence.
 * docs/allowances.md explains the rules and where they come from.
 */

/** The highest income tax band someone reaches in a tax year, with their interest counted in. */
export const TAX_BANDS = ['basic', 'higher', 'additional'] as const;
export type TaxBand = (typeof TAX_BANDS)[number];

/** The same in every tax year since the allowance began in 2016-17. */
export const SAVINGS_ALLOWANCE: Readonly<Record<TaxBand, number>> = {
  basic: 100_000,
  higher: 50_000,
  additional: 0,
};

export interface InterestSummary extends IncomeSummary {
  /** Null: the person has not said, so there is no allowance to measure against. */
  band: TaxBand | null;
  allowance: Allowance | null;
}

/** Adds up the interest of one tax year outside ISAs, pensions and crypto. */
export function summarizeInterest(
  year: number,
  accounts: readonly IncomeAccount[],
  flows: readonly IncomeFlow[],
  band: TaxBand | null,
): InterestSummary {
  const income = summarizeIncome(
    year,
    accounts.filter((a) => hasTaxableInterest(a.type)),
    // Interest charged, such as on an overdraft, cannot be taken off interest earned.
    flows.filter((f) => f.kind === 'interest' && f.amount > 0),
  );
  return {
    ...income,
    band,
    allowance: band === null ? null : allowance(SAVINGS_ALLOWANCE[band], income.total),
  };
}
