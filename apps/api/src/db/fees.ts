import { monthsBefore, normalizeDecimal, type AccountFee, type FeesAnswer } from '@finance/core';
import { and, eq, gt, lte, sql } from 'drizzle-orm';
import { listAccounts } from './accounts';
import type { Database } from './client';
import { listPositions } from './holdings';
import { accountFees, accounts, cashFlows, fundCharges, instruments, orders } from './schema/index';

const summed = (amount: typeof cashFlows.amountMinor | typeof orders.feesMinor) =>
  sql<string>`coalesce(sum(${amount}), 0)`.mapWith(Number);

export async function readFees(db: Database, today: string): Promise<FeesAnswer> {
  const yearAgo = monthsBefore(today, 12);
  const typed = new Map((await db.select().from(accountFees)).map((f) => [f.accountId, f]));
  const charges = new Map(
    (await db.select().from(fundCharges)).map((f) => [f.instrumentId, normalizeDecimal(f.charge)]),
  );
  const taken = await db
    .select({ accountId: cashFlows.accountId, amount: summed(cashFlows.amountMinor) })
    .from(cashFlows)
    .where(and(eq(cashFlows.kind, 'fee'), gt(cashFlows.date, yearAgo), lte(cashFlows.date, today)))
    .groupBy(cashFlows.accountId);
  const orderDay = sql`(${orders.executedAt} at time zone 'Europe/London')::date`;
  const dealt = await db
    .select({ accountId: orders.accountId, amount: summed(orders.feesMinor) })
    .from(orders)
    .where(sql`${orderDay} > ${yearAgo} and ${orderDay} <= ${today}`)
    .groupBy(orders.accountId);
  const amountOf = (rows: typeof taken, id: string) =>
    rows.find((r) => r.accountId === id)?.amount ?? 0;
  const positions = await listPositions(db);
  return {
    accounts: (await listAccounts(db)).map((account) => {
      const fee = typed.get(account.id);
      return {
        ...account,
        holdings: positions
          .filter((p) => p.accountId === account.id)
          .map(({ instrumentId, name, kind, value }) => ({
            instrumentId,
            name,
            kind,
            value,
            charge: charges.get(instrumentId) ?? null,
          })),
        fee:
          fee === undefined
            ? null
            : { rate: normalizeDecimal(fee.rate), most: fee.mostMinor, fixed: fee.fixedMinor },
        // Stored below zero, as money out. `0 -` and not a minus sign: that would make -0 of 0.
        charged: 0 - amountOf(taken, account.id),
        dealing: amountOf(dealt, account.id),
      };
    }),
  };
}

/** False: there is no such account. Null takes back what was typed in. */
export async function setAccountFee(
  db: Database,
  id: string,
  fee: AccountFee | null,
): Promise<boolean> {
  if ((await db.$count(accounts, eq(accounts.id, id))) === 0) return false;
  if (fee === null) await db.delete(accountFees).where(eq(accountFees.accountId, id));
  else {
    const set = { rate: fee.rate, mostMinor: fee.most, fixedMinor: fee.fixed };
    await db
      .insert(accountFees)
      .values({ accountId: id, ...set })
      .onConflictDoUpdate({ target: accountFees.accountId, set });
  }
  return true;
}

/** False: there is no such fund. */
export async function setFundCharge(
  db: Database,
  id: string,
  charge: string | null,
): Promise<boolean> {
  if ((await db.$count(instruments, eq(instruments.id, id))) === 0) return false;
  if (charge === null) await db.delete(fundCharges).where(eq(fundCharges.instrumentId, id));
  else {
    await db
      .insert(fundCharges)
      .values({ instrumentId: id, charge })
      .onConflictDoUpdate({ target: fundCharges.instrumentId, set: { charge } });
  }
  return true;
}
