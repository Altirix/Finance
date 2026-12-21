import type { AccountType } from './accounts';
import { ALLOWANCE_CURRENCY, taxYearOf, type Allowance } from './allowances';
import type { CashFlowKind } from './ledger';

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

const TAXED: ReadonlySet<AccountType> = new Set(['general', 'savings', 'current']);

/**
 * True for accounts whose interest is savings income. ISAs and pensions are free of tax, and what
 * a crypto account calls interest is a reward, which this allowance does not cover.
 */
export const hasTaxableInterest = (type: AccountType): boolean => TAXED.has(type);

export interface InterestSummary {
  /** Null: the person has not said, so there is no allowance to measure against. */
  band: TaxBand | null;
  total: number;
  allowance: Allowance | null;
  /** The accounts that paid interest in the year, the most first. */
  accounts: { id: string; name: string; type: AccountType; amount: number }[];
  /** Accounts that paid interest in another currency, which is not in the total. */
  notCounted: number;
}

interface InterestAccount {
  id: string;
  name: string;
  type: AccountType;
  currency: string;
}

interface InterestFlow {
  accountId: string;
  kind: CashFlowKind;
  date: string;
  amount: number;
}

/** Adds up the interest of one tax year outside ISAs, pensions and crypto. */
export function summarizeInterest(
  year: number,
  accounts: readonly InterestAccount[],
  flows: readonly InterestFlow[],
  band: TaxBand | null,
): InterestSummary {
  const earned = new Map<string, number>();
  for (const { accountId, kind, date, amount } of flows) {
    // Interest charged, such as on an overdraft, cannot be taken off interest earned.
    if (kind !== 'interest' || amount <= 0 || taxYearOf(date) !== year) continue;
    earned.set(accountId, (earned.get(accountId) ?? 0) + amount);
  }
  const paying = accounts.filter((a) => hasTaxableInterest(a.type) && earned.has(a.id));
  const counted = paying
    .filter((a) => a.currency === ALLOWANCE_CURRENCY)
    .map(({ id, name, type }) => ({ id, name, type, amount: earned.get(id) ?? 0 }))
    .sort((a, b) => b.amount - a.amount);
  const total = counted.reduce((sum, a) => sum + a.amount, 0);
  const limit = band === null ? null : SAVINGS_ALLOWANCE[band];
  return {
    band,
    total,
    allowance: limit === null ? null : { limit, used: total, left: Math.max(0, limit - total) },
    accounts: counted,
    notCounted: paying.length - counted.length,
  };
}
