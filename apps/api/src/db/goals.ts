import {
  goalProgress,
  holdsMoney,
  normalizeDecimal,
  type GoalInput,
  type GoalList,
} from '@finance/core';
import { asc, eq } from 'drizzle-orm';
import type { Database } from './client';
import { readRecords } from './growth';
import { accounts, goals } from './schema/index';

export async function readGoals(db: Database, today: string): Promise<GoalList> {
  const rows = await db
    .select({ goal: goals, type: accounts.type, currency: accounts.currency })
    .from(goals)
    .innerJoin(accounts, eq(accounts.id, goals.accountId))
    .orderBy(asc(goals.date), asc(goals.name));
  // An account can become a debt later. Its goal then waits, in case that was a mistake.
  const shown = rows.filter(({ type }) => holdsMoney(type));
  const records = await readRecords(
    db,
    shown.map(({ goal }) => goal.accountId),
  );
  return {
    goals: shown.map(({ goal: { targetMinor, ...rest }, type, currency }) => {
      const goal = { ...rest, target: targetMinor, growth: normalizeDecimal(rest.growth) };
      const own = records.get(goal.accountId) ?? { values: [], flows: [], orders: [] };
      return { ...goal, currency, ...goalProgress(goal, type, own, today) };
    }),
  };
}

/** False: there is no such account, or it is a home or a debt. Null takes the goal away. */
export async function setGoal(db: Database, id: string, goal: GoalInput | null): Promise<boolean> {
  const [account] = await db
    .select({ type: accounts.type })
    .from(accounts)
    .where(eq(accounts.id, id));
  if (account === undefined || !holdsMoney(account.type)) return false;
  if (goal === null) await db.delete(goals).where(eq(goals.accountId, id));
  else {
    const { target, ...same } = goal;
    const set = { ...same, targetMinor: target };
    await db
      .insert(goals)
      .values({ accountId: id, ...set })
      .onConflictDoUpdate({ target: goals.accountId, set });
  }
  return true;
}
