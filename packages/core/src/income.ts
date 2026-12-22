import type { AccountType } from './accounts';
import { ALLOWANCE_CURRENCY, taxYearOf } from './allowances';
import type { CashFlowKind } from './ledger';

/* What accounts paid out in a tax year: the sum behind both interest.ts and dividends.ts. */

export interface IncomeAccount {
  id: string;
  name: string;
  type: AccountType;
  currency: string;
}

export interface IncomeFlow {
  accountId: string;
  kind: CashFlowKind;
  date: string;
  /** Pence. */
  amount: number;
}

export interface IncomeSummary {
  total: number;
  /** The accounts that paid something in the year, the most first. */
  accounts: { id: string; name: string; type: AccountType; amount: number }[];
  /** Accounts that paid in another currency, which is not in the total. */
  notCounted: number;
}

/** Adds up the flows of one tax year in the accounts given. The caller picks which of each count. */
export function summarizeIncome(
  year: number,
  accounts: readonly IncomeAccount[],
  flows: readonly IncomeFlow[],
): IncomeSummary {
  const earned = new Map<string, number>();
  for (const { accountId, date, amount } of flows) {
    if (taxYearOf(date) === year) earned.set(accountId, (earned.get(accountId) ?? 0) + amount);
  }
  const paying = accounts.filter((a) => earned.has(a.id));
  const counted = paying
    .filter((a) => a.currency === ALLOWANCE_CURRENCY)
    .map(({ id, name, type }) => ({ id, name, type, amount: earned.get(id) ?? 0 }))
    .sort((a, b) => b.amount - a.amount);
  return {
    total: counted.reduce((sum, a) => sum + a.amount, 0),
    accounts: counted,
    notCounted: paying.length - counted.length,
  };
}
