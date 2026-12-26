import {
  type Account,
  type AccountChange,
  type AccountDetail,
  type DailyValue,
  type NewAccount,
  type NewValues,
} from '@finance/core';
import { and, asc, desc, eq, getTableColumns, inArray, notExists, sql } from 'drizzle-orm';
import type { Database, Transaction } from './client';
import { listPositions } from './holdings';
import { accounts, connections, dailyValues } from './schema/index';

type ValueRow = typeof dailyValues.$inferSelect;

const toValue = (row: ValueRow): DailyValue => ({
  date: row.date,
  amount: row.valueMinor,
  source: row.source,
});

function toAccount(row: typeof accounts.$inferSelect, latest: ValueRow | null): Account {
  const { id, name, institution, type, currency, flexible } = row;
  return { id, name, institution, type, currency, flexible, latest: latest && toValue(latest) };
}

/** Every account with its newest value, oldest account first. */
export async function listAccounts(db: Database): Promise<Account[]> {
  const newest = db
    .selectDistinctOn([dailyValues.accountId])
    .from(dailyValues)
    .orderBy(dailyValues.accountId, desc(dailyValues.date))
    .as('newest');
  const rows = await db
    .select({ account: getTableColumns(accounts), latest: newest._.selectedFields })
    .from(accounts)
    .leftJoin(newest, eq(newest.accountId, accounts.id))
    .orderBy(asc(accounts.createdAt), asc(accounts.id));
  return rows.map((row) =>
    toAccount(row.account, row.latest?.accountId == null ? null : (row.latest as ValueRow)),
  );
}

export async function readAccount(
  db: Database,
  id: string,
): Promise<Omit<AccountDetail, 'gap'> | null> {
  const [account] = await db.select().from(accounts).where(eq(accounts.id, id));
  if (account === undefined) return null;
  const values = await db
    .select()
    .from(dailyValues)
    .where(eq(dailyValues.accountId, id))
    .orderBy(desc(dailyValues.date));
  return {
    account: toAccount(account, values[0] ?? null),
    values: values.map(toValue),
    holdings: await listPositions(db, { accountId: id }),
  };
}

export async function createAccount(db: Database, input: NewAccount): Promise<string> {
  const { value, ...fields } = input;
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(accounts).values(fields).returning({ id: accounts.id });
    if (row === undefined) throw new Error('The insert returned no row');
    if (value !== undefined) {
      await tx.insert(dailyValues).values({
        accountId: row.id,
        date: value.date,
        valueMinor: value.amount,
        source: 'manual',
      });
    }
    return row.id;
  });
}

/** False when there is no such account. */
export async function changeAccount(
  db: Database,
  id: string,
  change: AccountChange,
): Promise<boolean> {
  const mine = eq(accounts.id, id);
  // An empty change has nothing to set, but must still say whether the account exists.
  const rows =
    Object.keys(change).length === 0
      ? await db.select({ id: accounts.id }).from(accounts).where(mine)
      : await db.update(accounts).set(change).where(mine).returning({ id: accounts.id });
  return rows.length > 0;
}

/**
 * Removes the account with everything stored for it. A connection that reads no other account goes
 * too, with its key.
 */
export async function deleteAccount(db: Database, id: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [gone] = await tx
      .delete(accounts)
      .where(eq(accounts.id, id))
      .returning({ connectionId: accounts.connectionId });
    if (gone === undefined) return false;
    if (gone.connectionId !== null) {
      const others = tx.select().from(accounts).where(eq(accounts.connectionId, connections.id));
      await tx
        .delete(connections)
        .where(and(eq(connections.id, gone.connectionId), notExists(others)));
    }
    return true;
  });
}

/** Types in the value of a day. It replaces whatever was stored for that day. */
export const setManualValue = (
  db: Database,
  accountId: string,
  date: string,
  amount: number,
): Promise<boolean> => setManualValues(db, { date, values: [{ accountId, amount }] });

/** The values of several accounts on one day. False, and nothing stored, when one is not there. */
export const setManualValues = (db: Database, input: NewValues): Promise<boolean> =>
  db.transaction(async (tx) => {
    const ids = input.values.map((v) => v.accountId);
    if ((await lockAccounts(tx, ids)).length !== ids.length) return false;
    await storeManualValues(tx, input);
    return true;
  });

/** The accounts that exist, locked in one order so two changes never wait for each other. */
export const lockAccounts = (tx: Transaction, ids: readonly string[]) =>
  tx
    .select()
    .from(accounts)
    .where(inArray(accounts.id, [...ids]))
    .orderBy(asc(accounts.id))
    .for('update');

/** The caller holds the lock of the accounts. */
export async function storeManualValues(tx: Transaction, input: NewValues): Promise<void> {
  await tx
    .insert(dailyValues)
    .values(
      input.values.map((v) => ({
        accountId: v.accountId,
        date: input.date,
        valueMinor: v.amount,
        source: 'manual' as const,
      })),
    )
    .onConflictDoUpdate({
      target: [dailyValues.accountId, dailyValues.date],
      set: { valueMinor: sql`excluded.value_minor`, cashMinor: null, source: 'manual' },
    });
}

export async function deleteValue(db: Database, accountId: string, date: string): Promise<boolean> {
  const rows = await db
    .delete(dailyValues)
    .where(and(eq(dailyValues.accountId, accountId), eq(dailyValues.date, date)))
    .returning({ date: dailyValues.date });
  return rows.length > 0;
}
