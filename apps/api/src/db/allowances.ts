import {
  FIRST_TAX_YEAR,
  summarizeAllowances,
  taxYearOf,
  taxYearStart,
  type AllowanceAnswer,
  type TaxYearChange,
} from '@finance/core';
import { and, asc, eq, gte, inArray } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Database } from './client';
import { accounts, cashFlows, taxYears } from './schema/index';

/** The years that can always be opened: this one and the three that can carry forward to it. */
const YEARS_SHOWN = 4;

export async function readAllowances(
  db: Database,
  year: number,
  today: string,
): Promise<AllowanceAnswer> {
  const other = alias(cashFlows, 'other');
  const accountRows = await db
    .select()
    .from(accounts)
    .orderBy(asc(accounts.createdAt), asc(accounts.id));
  const flows = await db
    .select({
      accountId: cashFlows.accountId,
      kind: cashFlows.kind,
      date: cashFlows.date,
      amount: cashFlows.amountMinor,
      counterpartAccountId: other.accountId,
    })
    .from(cashFlows)
    .leftJoin(other, eq(other.id, cashFlows.counterpartId))
    .where(
      and(
        gte(cashFlows.date, taxYearStart(FIRST_TAX_YEAR)),
        inArray(cashFlows.kind, [
          'contribution',
          'withdrawal',
          'employer_contribution',
          'tax_relief',
          'government_bonus',
          'transfer_in',
        ]),
      ),
    );
  const facts = new Map(
    (await db.select().from(taxYears)).map((row) => [
      row.year,
      {
        pensionLimit: row.pensionLimit,
        taperedLimit: row.taperedLimitMinor,
        pensionTotal: row.pensionTotalMinor,
      },
    ]),
  );

  const current = taxYearOf(today);
  const first = flows.reduce(
    (min, f) => Math.min(min, taxYearOf(f.date)),
    Math.max(FIRST_TAX_YEAR, current - YEARS_SHOWN + 1),
  );
  return {
    years: Array.from({ length: current - first + 1 }, (_, i) => current - i),
    facts: facts.get(year) ?? { pensionLimit: 'standard', taperedLimit: null, pensionTotal: null },
    summary: summarizeAllowances(year, accountRows, flows, facts),
  };
}

export async function setTaxYear(db: Database, year: number, change: TaxYearChange): Promise<void> {
  const row = {
    pensionLimit: change.pensionLimit,
    taperedLimitMinor: change.taperedLimit,
    pensionTotalMinor: change.pensionTotal,
  };
  await db
    .insert(taxYears)
    .values({ year, ...row })
    .onConflictDoUpdate({ target: taxYears.year, set: row });
}
