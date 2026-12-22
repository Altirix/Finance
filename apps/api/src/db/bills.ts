import {
  accountGroupOf,
  addDays,
  findRegular,
  lastPaid,
  upcomingBills,
  type BillInput,
  type BillsAnswer,
} from '@finance/core';
import { asc, eq } from 'drizzle-orm';
import { listAccounts } from './accounts';
import type { Database } from './client';
import { accounts, bills } from './schema/index';
import { readBankPayments } from './spending';

/** Two payments of a yearly bill, and some days more. */
const LOOK_BACK_DAYS = 760;

/** Bills with what each account holds after them, and those that its payments point to. */
export async function readBills(db: Database, today: string): Promise<BillsAnswer> {
  const rows = await db.select().from(bills).orderBy(asc(bills.name), asc(bills.id));
  const stored = rows.map(({ amountMinor: amount, ...bill }) => ({ ...bill, amount }));
  const payments = await readBankPayments(db, { from: addDays(today, -LOOK_BACK_DAYS) });
  const all = await listAccounts(db);
  // Bills go through these. The monthly interest of a cash ISA is not one.
  const cash = new Set(all.filter((a) => accountGroupOf(a.type) === 'cash').map((a) => a.id));
  return {
    accounts: all.flatMap(({ id, name, currency, latest }) => {
      const mine = stored.filter((b) => b.accountId === id);
      if (mine.length === 0) return [];
      const balance = latest === null ? null : { date: latest.date, amount: latest.amount };
      const paid = payments.filter((p) => p.accountId === id);
      return { id, name, currency, balance, upcoming: upcomingBills(mine, paid, balance, today) };
    }),
    bills: stored.map((bill) => {
      const last = lastPaid(bill, payments);
      return { ...bill, last: last === null ? null : { date: last.date, amount: last.amount } };
    }),
    found: findRegular(
      payments.filter((p) => cash.has(p.accountId)),
      stored,
      today,
    ),
  };
}

const toRow = ({ amount, ...input }: BillInput) => ({ ...input, amountMinor: amount });

const hasAccount = async (db: Database, id: string) =>
  (await db.$count(accounts, eq(accounts.id, id))) > 0;

/** The new bill's id, or null when there is no such account. */
export async function addBill(db: Database, input: BillInput): Promise<string | null> {
  if (!(await hasAccount(db, input.accountId))) return null;
  const [made] = await db.insert(bills).values(toRow(input)).returning({ id: bills.id });
  return made?.id ?? null;
}

/** False: there is no such bill or account. */
export async function changeBill(db: Database, id: string, input: BillInput): Promise<boolean> {
  if (!(await hasAccount(db, input.accountId))) return false;
  const changed = await db
    .update(bills)
    .set(toRow(input))
    .where(eq(bills.id, id))
    .returning({ id: bills.id });
  return changed.length > 0;
}

export async function deleteBill(db: Database, id: string): Promise<boolean> {
  const gone = await db.delete(bills).where(eq(bills.id, id)).returning({ id: bills.id });
  return gone.length > 0;
}
