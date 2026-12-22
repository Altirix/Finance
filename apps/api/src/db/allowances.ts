import {
  FIRST_TAX_YEAR,
  HOME_CURRENCY,
  isSheltered,
  londonDay,
  summarizeCapitalGains,
  summarizeDividends,
  summarizeAllowances,
  summarizeInterest,
  summarizeTaxReturn,
  taxYearOf,
  taxYearStart,
  type AllowanceAnswer,
  type TaxBand,
  type TaxYearChange,
} from '@finance/core';
import { and, asc, eq, gte, inArray } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Database } from './client';
import { readTaxableSales } from './holdings';
import { accounts, cashFlows, instruments, orders, taxYears } from './schema/index';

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
      payer: { name: instruments.name, kind: instruments.kind, isin: instruments.isin },
    })
    .from(cashFlows)
    .leftJoin(other, eq(other.id, cashFlows.counterpartId))
    .leftJoin(instruments, eq(instruments.id, cashFlows.instrumentId))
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
          'interest',
          'dividend',
        ]),
      ),
    );
  const yearRows = await db.select().from(taxYears);
  const facts = new Map(
    yearRows.map((row) => [
      row.year,
      {
        pensionLimit: row.pensionLimit,
        taperedLimit: row.taperedLimitMinor,
        pensionTotal: row.pensionTotalMinor,
      },
    ]),
  );

  const holdings = await readTaxableSales(db, HOME_CURRENCY);
  const sold = holdings.flatMap((h) => [...h.sales, ...h.unknown]);
  const lossesGiven = new Map(
    yearRows.flatMap((row) =>
      row.earlierLossesMinor === null ? [] : [[row.year, row.earlierLossesMinor] as const],
    ),
  );
  const band = yearRows.find((row) => row.year === year)?.taxBand ?? null;

  const capitalGains = summarizeCapitalGains(year, holdings, lossesGiven, band);

  const current = taxYearOf(today);
  const first = [...flows, ...sold]
    .map((f) => taxYearOf(f.date))
    .filter((y) => y >= FIRST_TAX_YEAR)
    .reduce((min, y) => Math.min(min, y), Math.max(FIRST_TAX_YEAR, current - YEARS_SHOWN + 1));
  return {
    years: Array.from({ length: current - first + 1 }, (_, i) => current - i),
    facts: facts.get(year) ?? { pensionLimit: 'standard', taperedLimit: null, pensionTotal: null },
    summary: summarizeAllowances(year, accountRows, flows, facts),
    interest: summarizeInterest(year, accountRows, flows, band),
    dividends: summarizeDividends(year, accountRows, flows, band),
    capitalGains: {
      ...capitalGains,
      notCounted: await countOtherSellers(db, year, accountRows),
    },
    taxReturn: summarizeTaxReturn(year, accountRows, flows, capitalGains.sales),
  };
}

/** Accounts in another currency, outside ISAs and pensions, that sold something in the year. */
async function countOtherSellers(
  db: Database,
  year: number,
  accountRows: readonly (typeof accounts.$inferSelect)[],
): Promise<number> {
  const others = accountRows.filter((a) => a.currency !== HOME_CURRENCY && !isSheltered(a.type));
  if (others.length === 0) return 0;
  const sales = await db
    .select({ accountId: orders.accountId, at: orders.executedAt })
    .from(orders)
    .where(
      and(
        eq(orders.side, 'sell'),
        inArray(
          orders.accountId,
          others.map((a) => a.id),
        ),
      ),
    );
  const inYear = sales.filter((s) => taxYearOf(londonDay(s.at)) === year);
  return new Set(inYear.map((s) => s.accountId)).size;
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

type YearFact = Partial<Pick<typeof taxYears.$inferInsert, 'taxBand' | 'earlierLossesMinor'>>;

/** Kept apart from the pension facts, so saving one never changes the other. */
async function setYearFact(db: Database, year: number, fact: YearFact): Promise<void> {
  await db
    .insert(taxYears)
    .values({ year, pensionLimit: 'standard', ...fact })
    .onConflictDoUpdate({ target: taxYears.year, set: fact });
}

export const setTaxBand = (db: Database, year: number, taxBand: TaxBand | null) =>
  setYearFact(db, year, { taxBand });
export const setEarlierLosses = (db: Database, year: number, amount: number | null) =>
  setYearFact(db, year, { earlierLossesMinor: amount });
