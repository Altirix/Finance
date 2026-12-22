import { addDays, londonDay, MAX_PRICE_AGE_DAYS, scaledToDecimal } from '@finance/core';
import { and, asc, eq, gte, inArray, isNull } from 'drizzle-orm';
import type { Database, Transaction } from '../db/client';
import { chunks } from '../db/record';
import {
  accounts,
  cashBalances,
  cashFlows,
  dailyValues,
  fxRates,
  holdings,
  holdingValues,
  orders,
  prices,
} from '../db/schema/index';
import { advance, inOrder, noPositions, type LedgerOrder } from './positions';
import { Series, worth } from './series';

/** The accounts whose holdings and values are worked out here: no connection, orders from files. */
export async function fileAccountIds(db: Database): Promise<string[]> {
  const rows = await db
    .selectDistinct({ id: accounts.id })
    .from(accounts)
    .innerJoin(orders, and(eq(orders.accountId, accounts.id), eq(orders.source, 'file')))
    .where(isNull(accounts.connectionId));
  return rows.map((r) => r.id);
}

export async function ledgerOf(tx: Database, accountId: string): Promise<LedgerOrder[]> {
  const rows = await tx.select().from(orders).where(eq(orders.accountId, accountId));
  return inOrder(rows.map((o) => ({ ...o, total: o.totalMinor })));
}

/** `rows` by a key, each list in the order it came. */
function grouped<T extends { date: string }>(rows: readonly T[], key: (row: T) => string) {
  const lists = new Map<string, T[]>();
  for (const row of rows) {
    const list = lists.get(key(row));
    if (list === undefined) lists.set(key(row), [row]);
    else list.push(row);
  }
  return new Map([...lists].map(([k, list]) => [k, new Series(list)]));
}

/** The cash on each day: the last balance a file gave, moved on by what is stored after it. */
async function cashReader(tx: Transaction, accountId: string, ledger: readonly LedgerOrder[]) {
  const balances = new Series(
    await tx
      .select({ date: cashBalances.date, amount: cashBalances.amountMinor })
      .from(cashBalances)
      .where(eq(cashBalances.accountId, accountId))
      .orderBy(asc(cashBalances.date)),
  );
  const flows = await tx
    .select({ date: cashFlows.date, amount: cashFlows.amountMinor })
    .from(cashFlows)
    .where(eq(cashFlows.accountId, accountId));
  const moves = [
    ...flows,
    ...ledger.map((o) => ({
      date: londonDay(o.executedAt),
      amount: o.side === 'buy' ? -o.total : o.total,
    })),
  ];
  return (day: string): number | null => {
    const stated = balances.on(day);
    if (stated === null) return null;
    const cash = moves
      .filter((m) => m.date > stated.date && m.date <= day)
      .reduce((sum, m) => sum + m.amount, stated.amount);
    // Below zero: a payment in is missing, so the cash is not known.
    return cash < 0 ? null : cash;
  };
}

/**
 * Works out what an account kept from files holds, and what it was worth on each day from `from`
 * on (null: from the first price). A day gets a value only when everything held has a price. A
 * value typed in by hand stays. Without orders there is nothing to work out.
 */
export async function revalue(
  db: Database,
  accountId: string,
  today: string,
  from: string | null = null,
): Promise<void> {
  await db.transaction(async (tx) => {
    const [account] = await tx
      .select()
      .from(accounts)
      .where(eq(accounts.id, accountId))
      .for('update');
    if (account === undefined || account.connectionId !== null) return;
    const ledger = await ledgerOf(tx, accountId);
    const [oldest] = ledger;
    if (oldest === undefined) return;

    const ids = [...new Set(ledger.map((o) => o.instrumentId))];
    const priceRows = await tx
      .select()
      .from(prices)
      .where(inArray(prices.instrumentId, ids))
      .orderBy(asc(prices.date));
    const priceOf = grouped(priceRows, (p) => p.instrumentId);
    const rates = grouped(
      await tx.select().from(fxRates).orderBy(asc(fxRates.date)),
      (r) => r.currency,
    );
    const cashOn = await cashReader(tx, accountId, ledger);

    const firstOrder = londonDay(oldest.executedAt);
    const firstPrice = priceRows[0]?.date ?? today;
    const start = [firstOrder, firstPrice, from ?? ''].reduce((a, b) => (a > b ? a : b));

    // A sale of more than was bought shows that orders are missing, so every day before it is
    // wrong too: the account then gets no values, and that holding no quantity.
    const whole = noPositions();
    advance(whole, ledger, 0, today);
    const missing = whole.incomplete;

    const valueRows: (typeof dailyValues.$inferInsert)[] = [];
    const heldRows: (typeof holdingValues.$inferInsert)[] = [];
    const positions = noPositions();
    let next = 0;
    // `today` is always done, so the holdings are right also before the first price.
    for (let day = start < today ? start : today; day <= today; day = addDays(day, 1)) {
      next = advance(positions, ledger, next, day);
      const perPound = (currency: string) =>
        currency === 'GBP'
          ? '1'
          : (rates.get(currency)?.on(day, MAX_PRICE_AGE_DAYS)?.perPound ?? null);
      let invested: number | null = missing.size === 0 ? 0 : null;
      for (const [instrumentId, { quantity, cost }] of positions.held) {
        const price = priceOf.get(instrumentId)?.on(day, MAX_PRICE_AGE_DAYS) ?? null;
        const value = price && worth(quantity, price, account.currency, perPound);
        invested = invested === null || value === null ? null : invested + value;
        if (missing.has(instrumentId)) continue;
        heldRows.push({
          accountId,
          instrumentId,
          date: day,
          quantity: scaledToDecimal(quantity),
          costMinor: cost,
          valueMinor: value,
        });
      }
      if (invested === null) continue;
      const cash = cashOn(day);
      valueRows.push({
        accountId,
        date: day,
        valueMinor: invested + (cash ?? 0),
        cashMinor: cash,
        source: 'prices',
      });
    }

    const since = from === null ? '0001-01-01' : start;
    await tx
      .delete(dailyValues)
      .where(
        and(
          eq(dailyValues.accountId, accountId),
          eq(dailyValues.source, 'prices'),
          gte(dailyValues.date, since),
        ),
      );
    // What is left on these days was typed in by hand, and wins.
    for (const rows of chunks(valueRows)) {
      await tx.insert(dailyValues).values(rows).onConflictDoNothing();
    }
    await tx
      .delete(holdingValues)
      .where(and(eq(holdingValues.accountId, accountId), gte(holdingValues.date, since)));
    for (const rows of chunks(heldRows)) await tx.insert(holdingValues).values(rows);

    await tx.delete(holdings).where(eq(holdings.accountId, accountId));
    const now = heldRows.filter((r) => r.date === today).map(({ date: _date, ...row }) => row);
    for (const rows of chunks(now)) await tx.insert(holdings).values(rows);
    await tx.update(accounts).set({ holdingsOn: today }).where(eq(accounts.id, accountId));
  });
}
