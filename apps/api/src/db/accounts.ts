import {
  normalizeDecimal,
  type Account,
  type AccountChange,
  type AccountDetail,
  type DailyValue,
  type NewAccount,
} from '@finance/core';
import { and, asc, desc, eq, getTableColumns, notExists, sql } from 'drizzle-orm';
import type { Database } from './client';
import { accounts, connections, dailyValues, holdings, instruments } from './schema/index';

type ValueRow = typeof dailyValues.$inferSelect;

const toValue = (row: ValueRow): DailyValue => ({
  date: row.date,
  amount: row.valueMinor,
  source: row.source,
});

function toAccount(row: typeof accounts.$inferSelect, latest: ValueRow | null): Account {
  const { id, name, institution, type, currency } = row;
  return { id, name, institution, type, currency, latest: latest && toValue(latest) };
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

export async function readAccount(db: Database, id: string): Promise<AccountDetail | null> {
  const [account] = await db.select().from(accounts).where(eq(accounts.id, id));
  if (account === undefined) return null;
  const values = await db
    .select()
    .from(dailyValues)
    .where(eq(dailyValues.accountId, id))
    .orderBy(desc(dailyValues.date));
  const held = await db
    .select()
    .from(holdings)
    .innerJoin(instruments, eq(instruments.id, holdings.instrumentId))
    .where(eq(holdings.accountId, id))
    .orderBy(sql`${holdings.valueMinor} desc nulls last`, asc(instruments.name));
  return {
    account: toAccount(account, values[0] ?? null),
    values: values.map(toValue),
    holdings: held.map(({ holdings: h, instruments: i }) => ({
      instrumentId: i.id,
      name: i.name,
      symbol: i.symbol,
      kind: i.kind,
      quantity: normalizeDecimal(h.quantity),
      cost: h.costMinor,
      value: h.valueMinor,
    })),
  };
}

export async function createAccount(db: Database, input: NewAccount): Promise<string> {
  const { value, ...fields } = input;
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(accounts).values(fields).returning({ id: accounts.id });
    if (row === undefined) throw new Error('The insert returned no row');
    await tx
      .insert(dailyValues)
      .values({ accountId: row.id, date: value.date, valueMinor: value.amount, source: 'manual' });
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
export async function setManualValue(
  db: Database,
  accountId: string,
  date: string,
  amount: number,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [account] = await tx
      .select({ id: accounts.id })
      .from(accounts)
      .where(eq(accounts.id, accountId))
      .for('update');
    if (account === undefined) return false;
    const row = { valueMinor: amount, cashMinor: null, source: 'manual' as const };
    await tx
      .insert(dailyValues)
      .values({ accountId, date, ...row })
      .onConflictDoUpdate({ target: [dailyValues.accountId, dailyValues.date], set: row });
    return true;
  });
}

export async function deleteValue(db: Database, accountId: string, date: string): Promise<boolean> {
  const rows = await db
    .delete(dailyValues)
    .where(and(eq(dailyValues.accountId, accountId), eq(dailyValues.date, date)))
    .returning({ date: dailyValues.date });
  return rows.length > 0;
}
