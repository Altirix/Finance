import {
  addDays,
  addMonths,
  HOME_CURRENCY,
  PAIR_DAYS,
  sortPayments,
  summarizeSpending,
  type BankPayment,
  type CategoryRuleInput,
  type CategoryRuleList,
  type SpendingAnswer,
  type SpendingCategory,
} from '@finance/core';
import { and, asc, countDistinct, desc, eq, gte, lt, min, ne, sql } from 'drizzle-orm';
import type { Database, Transaction } from './client';
import { accounts, bankPayments, categoryRules } from './schema/index';

export type StoredBankPayment = BankPayment & { accountName: string; currency: string };

/** Payments of every account, or those from one day to before another. Newest first. */
export async function readBankPayments(
  db: Database | Transaction,
  { from, before }: { from?: string; before?: string } = {},
): Promise<StoredBankPayment[]> {
  const rows = await db
    .select({ payment: bankPayments, accountName: accounts.name, currency: accounts.currency })
    .from(bankPayments)
    .innerJoin(accounts, eq(accounts.id, bankPayments.accountId))
    .where(
      and(
        from === undefined ? undefined : gte(bankPayments.date, from),
        before === undefined ? undefined : lt(bankPayments.date, before),
      ),
    )
    .orderBy(desc(bankPayments.date), asc(bankPayments.payee), asc(bankPayments.id));
  return rows.map(({ payment: p, accountName, currency }) => ({
    id: p.id,
    accountId: p.accountId,
    accountName,
    currency,
    date: p.date,
    amount: p.amountMinor,
    payee: p.payee,
    detail: p.detail,
    chosen: p.chosenCategory,
    bankCategory: p.bankCategory,
  }));
}

export const readRules = (db: Database | Transaction): Promise<CategoryRuleList['rules']> =>
  db.select().from(categoryRules).orderBy(asc(categoryRules.text));

const firstDay = (month: string) => `${month}-01`;

/** One month of every account in pounds. `today` says whether it is still running. */
export async function readSpending(
  db: Database,
  month: string,
  today: string,
): Promise<SpendingAnswer> {
  const [oldest] = await db
    .select({ date: min(bankPayments.date) })
    .from(bankPayments)
    .innerJoin(accounts, eq(accounts.id, bankPayments.accountId))
    .where(eq(accounts.currency, HOME_CURRENCY));
  const [other] = await db
    .select({ count: countDistinct(accounts.id) })
    .from(bankPayments)
    .innerJoin(accounts, eq(accounts.id, bankPayments.accountId))
    .where(ne(accounts.currency, HOME_CURRENCY));
  const lastMonth = addMonths(month, -1);
  const nextMonth = addMonths(month, 1);
  // A little more on both sides, so a move over the end of a month finds its other half.
  const read = await readBankPayments(db, {
    from: addDays(firstDay(lastMonth), -PAIR_DAYS),
    before: addDays(firstDay(nextMonth), PAIR_DAYS),
  });
  const sorted = sortPayments(
    read.filter((p) => p.currency === HOME_CURRENCY),
    await readRules(db),
  );
  const payments = sorted.filter((p) => p.date.startsWith(month));
  const running = month === today.slice(0, 7);
  const before = sorted.filter(
    (p) => p.date.startsWith(lastMonth) && (!running || p.date.slice(8) <= today.slice(8)),
  );
  const oldestMonth = oldest?.date?.slice(0, 7) ?? null;
  const months: string[] = [];
  if (oldestMonth !== null) {
    for (let m = today.slice(0, 7); m >= oldestMonth; m = addMonths(m, -1)) months.push(m);
  }
  return {
    months,
    month,
    ...summarizeSpending(payments),
    before:
      oldestMonth === null || oldestMonth >= lastMonth
        ? null
        : { month: lastMonth, spent: summarizeSpending(before).spent },
    payments: payments.map((p) => ({
      id: p.id,
      accountId: p.accountId,
      accountName: p.accountName,
      date: p.date,
      amount: p.amount,
      payee: p.payee,
      detail: p.detail,
      category: p.category,
      sortedBy: p.sortedBy,
    })),
    notCounted: other?.count ?? 0,
  };
}

/** False: there is no such payment. */
export async function chooseCategory(
  db: Database,
  id: string,
  category: SpendingCategory | null,
): Promise<boolean> {
  const changed = await db
    .update(bankPayments)
    .set({ chosenCategory: category })
    .where(eq(bankPayments.id, id))
    .returning({ id: bankPayments.id });
  return changed.length > 0;
}

/** Adds a rule. It takes the place of the one with the same text. */
export const setRule = (db: Database, input: CategoryRuleInput): Promise<void> =>
  db.transaction(async (tx) => {
    await tx.delete(categoryRules).where(sql`lower(${categoryRules.text}) = lower(${input.text})`);
    await tx.insert(categoryRules).values(input);
  });

export async function deleteRule(db: Database, id: string): Promise<boolean> {
  const gone = await db
    .delete(categoryRules)
    .where(eq(categoryRules.id, id))
    .returning({ id: categoryRules.id });
  return gone.length > 0;
}
