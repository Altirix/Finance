import {
  accountHistory,
  growthOf,
  HOME_CURRENCY,
  londonDay,
  tracksGrowth,
  type AccountHistory,
  type Growth,
  type TotalGrowth,
} from '@finance/core';
import { asc, eq, inArray } from 'drizzle-orm';
import type { Database } from './client';
import { accounts, cashFlows, dailyValues, orders } from './schema/index';

function groupBy<T extends { accountId: string }>(rows: readonly T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(row.accountId);
    if (group === undefined) groups.set(row.accountId, [row]);
    else group.push(row);
  }
  return groups;
}

/** The history of each account that has a value, by account id. */
async function histories(
  db: Database,
  ids: readonly string[],
): Promise<Map<string, AccountHistory>> {
  const values = groupBy(
    await db
      .select({
        accountId: dailyValues.accountId,
        date: dailyValues.date,
        value: dailyValues.valueMinor,
        cash: dailyValues.cashMinor,
        source: dailyValues.source,
      })
      .from(dailyValues)
      .where(inArray(dailyValues.accountId, [...ids])),
  );
  const flows = groupBy(
    await db
      .select({
        accountId: cashFlows.accountId,
        date: cashFlows.date,
        kind: cashFlows.kind,
        amount: cashFlows.amountMinor,
      })
      .from(cashFlows)
      .where(inArray(cashFlows.accountId, [...ids])),
  );
  const made = groupBy(
    await db
      .select({
        accountId: orders.accountId,
        at: orders.executedAt,
        side: orders.side,
        total: orders.totalMinor,
        fees: orders.feesMinor,
      })
      .from(orders)
      .where(inArray(orders.accountId, [...ids])),
  );
  const found = new Map<string, AccountHistory>();
  for (const id of ids) {
    const history = accountHistory(
      (values.get(id) ?? []).map(({ date, value, cash, source }) => ({
        date,
        value,
        // Worked out from prices with no cash statement. A typed-in value is the whole account.
        withoutCash: source === 'prices' && cash === null,
      })),
      flows.get(id) ?? [],
      (made.get(id) ?? []).map(({ at, side, total, fees }) => ({
        date: londonDay(at),
        side,
        total,
        fees: fees ?? 0,
      })),
    );
    if (history !== null) found.set(id, history);
  }
  return found;
}

/** All investment accounts in pounds since `from`, together and one by one. */
export async function readTotalGrowth(db: Database, from: string | null): Promise<TotalGrowth> {
  const rows = await db
    .select({ id: accounts.id, type: accounts.type })
    .from(accounts)
    .where(eq(accounts.currency, HOME_CURRENCY))
    .orderBy(asc(accounts.createdAt), asc(accounts.id));
  const found = await histories(
    db,
    rows.filter((row) => tracksGrowth(row.type)).map((row) => row.id),
  );
  return {
    growth: growthOf([...found.values()], from),
    accounts: [...found].flatMap(([id, history]) => {
      const growth = growthOf([history], from);
      return growth === null ? [] : [{ id, summary: growth.summary }];
    }),
  };
}

/** Null when there is no such account. */
export async function readAccountGrowth(
  db: Database,
  id: string,
  from: string | null,
): Promise<{ growth: Growth | null } | null> {
  const [account] = await db
    .select({ type: accounts.type })
    .from(accounts)
    .where(eq(accounts.id, id));
  if (account === undefined) return null;
  if (!tracksGrowth(account.type)) return { growth: null };
  return { growth: growthOf([...(await histories(db, [id])).values()], from) };
}
