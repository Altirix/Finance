import {
  accountHistory,
  compareWithIndex,
  growthOf,
  HOME_CURRENCY,
  londonDay,
  netWorthOf,
  tracksGrowth,
  type AccountGrowth,
  type AccountHistory,
  type AccountRecords,
  type BenchmarkAnswer,
  type IndexPrice,
  type TotalGrowth,
} from '@finance/core';
import { asc, eq, inArray } from 'drizzle-orm';
import { describePast } from '../ledger/past';
import type { Database } from './client';
import { accounts, cashFlows, dailyValues, orders } from './schema/index';

/** The rows of each account, in the order they came. */
export function groupBy<T extends { accountId: string }>(rows: readonly T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(row.accountId);
    if (group === undefined) groups.set(row.accountId, [row]);
    else group.push(row);
  }
  return groups;
}

/** The values, cash flows and orders of each account, by account id. */
export async function readRecords(
  db: Database,
  ids: readonly string[],
): Promise<Map<string, AccountRecords>> {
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
  return new Map(
    ids.map((id) => [
      id,
      {
        values: (values.get(id) ?? []).map(({ date, value, cash, source }) => ({
          date,
          value,
          cash,
          // Worked out from prices with no cash statement. A typed-in value is the whole account.
          withoutCash: source === 'prices' && cash === null,
        })),
        flows: flows.get(id) ?? [],
        orders: (made.get(id) ?? []).map(({ at, side, total, fees }) => ({
          date: londonDay(at),
          side,
          total,
          fees: fees ?? 0,
        })),
      },
    ]),
  );
}

/** The history of each account that has a value, by account id. */
async function histories(
  db: Database,
  ids: readonly string[],
): Promise<Map<string, AccountHistory>> {
  const found = new Map<string, AccountHistory>();
  for (const [id, { values, flows, orders: made }] of await readRecords(db, ids)) {
    const history = accountHistory(values, flows, made);
    if (history !== null) found.set(id, history);
  }
  return found;
}

/** Every investment account in pounds that has a value, oldest account first. */
async function investments(db: Database) {
  const rows = await db
    .select({ id: accounts.id, name: accounts.name, type: accounts.type })
    .from(accounts)
    .where(eq(accounts.currency, HOME_CURRENCY))
    .orderBy(asc(accounts.createdAt), asc(accounts.id));
  const tracked = rows.filter((row) => tracksGrowth(row.type));
  const found = await histories(
    db,
    tracked.map((row) => row.id),
  );
  return { found, names: new Map(tracked.map((row) => [row.id, row.name])) };
}

/** The values of each account in pounds, whatever it is. */
async function allValues(db: Database) {
  const rows = await db
    .select({
      accountId: dailyValues.accountId,
      date: dailyValues.date,
      value: dailyValues.valueMinor,
    })
    .from(dailyValues)
    .innerJoin(accounts, eq(accounts.id, dailyValues.accountId))
    .where(eq(accounts.currency, HOME_CURRENCY));
  return [...groupBy(rows).values()];
}

/** All investment accounts in pounds since `from`, together and one by one. */
export async function readTotalGrowth(db: Database, from: string | null): Promise<TotalGrowth> {
  const { found } = await investments(db);
  const past = await Promise.all([...found.keys()].map((id) => describePast(db, id, from)));
  return {
    growth: growthOf([...found.values()], from),
    accounts: [...found].flatMap(([id, history]) => {
      const growth = growthOf([history], from);
      return growth === null ? [] : [{ id, summary: growth.summary }];
    }),
    worth: netWorthOf(await allValues(db), from),
    past: past.filter((p) => p !== null),
  };
}

/** The same accounts beside an index, together and one by one. */
export async function readComparison(
  db: Database,
  prices: readonly IndexPrice[],
  from: string | null,
): Promise<Pick<BenchmarkAnswer, 'total' | 'accounts'>> {
  const { found, names } = await investments(db);
  return {
    total: compareWithIndex([...found.values()], prices, from),
    accounts: [...found].flatMap(([id, history]) => {
      const compared = compareWithIndex([history], prices, from);
      return compared === null
        ? []
        : [{ id, name: names.get(id) ?? '', summary: compared.summary }];
    }),
  };
}

/** Null when there is no such account. */
export async function readAccountGrowth(
  db: Database,
  id: string,
  from: string | null,
): Promise<AccountGrowth | null> {
  const [account] = await db
    .select({ type: accounts.type })
    .from(accounts)
    .where(eq(accounts.id, id));
  if (account === undefined) return null;
  if (!tracksGrowth(account.type)) return { growth: null, past: null };
  return {
    growth: growthOf([...(await histories(db, [id])).values()], from),
    past: await describePast(db, id, from),
  };
}
