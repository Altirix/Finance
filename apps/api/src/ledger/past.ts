import {
  addDays,
  decimalToScaled,
  isExternalFlow,
  londonDay,
  MAX_PRICE_AGE_DAYS,
  scaledToDecimal,
  tracksGrowth,
  type PastValues,
} from '@finance/core';
import { and, asc, eq, gte, inArray, lt } from 'drizzle-orm';
import type { Database } from '../db/client';
import { chunks } from '../db/record';
import {
  accounts,
  cashFlows,
  dailyValues,
  fxRates,
  holdingValues,
  instruments,
  orders,
  prices,
  shareMoves,
} from '../db/schema/index';
import { goBack, type PastDay, type UnitMove } from './positions';
import { ratesOn, seriesBy, worth } from './series';

/*
 * What a connected account was worth before its first read. A provider says what it holds now, and
 * its orders, splits, mergers and payments lead back from there. docs/data-model.md has the rules.
 */

/** How many days before the first read are worked out: what the price service gives for free. */
export const PAST_DAYS = 365;

/** Something held in the past, and an amount of it whose worth on a day is known. */
export interface PastHolding {
  instrumentId: string;
  known: { date: string; quantity: string; value: number; currency: string } | null;
}

interface Facts {
  accountId: string;
  currency: string;
  /** The first day that was read. */
  until: string;
  cash: number | null;
  held: Map<string, bigint>;
  units: UnitMove[];
  /** The splits on record, as "instrument day". */
  splits: Set<string>;
  money: { date: string; amount: number }[];
  hasPayments: boolean;
  /** The day of the first order or cash flow. Before it nothing is known. */
  since: string;
  holdings: PastHolding[];
}

/** The accounts that have growth. Those that no connection has read have no past to work out. */
export async function trackedIds(db: Database): Promise<string[]> {
  const rows = await db
    .select({ id: accounts.id, type: accounts.type })
    .from(accounts)
    .orderBy(asc(accounts.createdAt), asc(accounts.id));
  return rows.filter((r) => tracksGrowth(r.type)).map((r) => r.id);
}

/** Null when nothing leads back from the first read: no read yet, or nothing happened before it. */
async function readFacts(db: Database, accountId: string): Promise<Facts | null> {
  const [account] = await db.select().from(accounts).where(eq(accounts.id, accountId));
  if (account === undefined) return null;
  const [first] = await db
    .select()
    .from(dailyValues)
    .where(and(eq(dailyValues.accountId, accountId), eq(dailyValues.source, 'connection')))
    .orderBy(asc(dailyValues.date))
    .limit(1);
  if (first === undefined) return null;
  const until = first.date;
  const { currency } = account;
  const [read] = await db
    .select({ date: holdingValues.date })
    .from(holdingValues)
    .where(and(eq(holdingValues.accountId, accountId), gte(holdingValues.date, until)))
    .orderBy(asc(holdingValues.date))
    .limit(1);
  const heldOn = read?.date ?? account.holdingsOn;
  if (heldOn === null || heldOn < until) return null;
  const heldRows = await db
    .select()
    .from(holdingValues)
    .where(and(eq(holdingValues.accountId, accountId), eq(holdingValues.date, heldOn)));
  const made = await db
    .select()
    .from(orders)
    .where(eq(orders.accountId, accountId))
    .orderBy(asc(orders.executedAt));
  const flows = await db.select().from(cashFlows).where(eq(cashFlows.accountId, accountId));
  const moves = await db.select().from(shareMoves).where(eq(shareMoves.accountId, accountId));
  const dated = made.map((order) => ({ ...order, date: londonDay(order.executedAt) }));
  const since = [...dated, ...flows, ...moves].map((m) => m.date).sort()[0];
  if (since === undefined || since >= until) return null;

  const inWindow = (date: string) => date > addDays(until, -PAST_DAYS) && date <= heldOn;
  const known = new Map<string, PastHolding['known']>(
    moves.filter((m) => inWindow(m.date)).map((m) => [m.instrumentId, null]),
  );
  for (const { instrumentId, date, quantity, totalMinor: value } of dated) {
    if (inWindow(date)) {
      known.set(instrumentId, { date, quantity, value, currency });
    }
  }
  for (const { instrumentId, date, quantity, valueMinor: value } of heldRows) {
    known.set(
      instrumentId,
      value === null ? (known.get(instrumentId) ?? null) : { date, quantity, value, currency },
    );
  }
  return {
    accountId,
    currency,
    until,
    cash: first.cashMinor,
    held: new Map(heldRows.map((h) => [h.instrumentId, decimalToScaled(h.quantity)])),
    units: [
      ...dated.map(({ date, instrumentId, side, quantity }) => ({
        date,
        instrumentId,
        change: decimalToScaled(quantity) * (side === 'buy' ? 1n : -1n),
      })),
      ...moves.map(({ date, instrumentId, quantity }) => ({
        date,
        instrumentId,
        change: decimalToScaled(quantity),
      })),
    ]
      .filter((m) => m.date <= heldOn)
      // The holdings can be a newer read than the value: everything until then is taken off.
      .map((m) => ({ ...m, date: m.date > until ? until : m.date })),
    splits: new Set(
      moves.filter((m) => m.kind === 'split').map((m) => `${m.instrumentId} ${m.date}`),
    ),
    money: [
      ...dated.map((o) => ({
        date: o.date,
        amount: o.side === 'buy' ? -o.totalMinor : o.totalMinor,
      })),
      ...flows.map((f) => ({ date: f.date, amount: f.amountMinor })),
    ],
    hasPayments: flows.some((f) => isExternalFlow(f.kind)),
    since,
    holdings: [...known].map(([instrumentId, facts]) => ({ instrumentId, known: facts })),
  };
}

/** A closing price that moves this much in a day is a share split. */
const isSplit = (before: string, after: string) => {
  const [a, b] = [decimalToScaled(before) * 10n, decimalToScaled(after) * 10n];
  return a * 10n >= b * 18n || b * 10n >= a * 18n;
};

/** The days that count: none before a split that is not on record, as the quantity was another. */
function afterSplits(
  days: readonly PastDay[],
  rows: readonly (typeof prices.$inferSelect)[],
  known: ReadonlySet<string>,
): readonly PastDay[] {
  const heldOn = new Map(days.map((d) => [d.date, d.held]));
  let from = '';
  for (const list of Map.groupBy(rows, (r) => r.instrumentId).values()) {
    list.forEach((row, i) => {
      const before = list[i - 1];
      if (before === undefined || row.date <= from || !isSplit(before.price, row.price)) return;
      if (known.has(`${row.instrumentId} ${row.date}`)) return;
      if (heldOn.get(addDays(row.date, -1))?.has(row.instrumentId) === true) from = row.date;
    });
  }
  return days.filter((d) => d.date >= from);
}

/**
 * Works out what a connected account held and was worth on the days before its first read, as far
 * back as its orders and the prices go. It may run at any time and gives the same result. A day
 * gets a value only when everything held has a price, and a value typed in by hand stays.
 */
export async function fillPast(db: Database, accountId: string): Promise<void> {
  await db.transaction(async (tx) => {
    // The lock makes a read of the account wait.
    await tx.select().from(accounts).where(eq(accounts.id, accountId)).for('update');
    const facts = await readFacts(tx, accountId);
    if (facts === null) return;
    const { until, currency } = facts;
    const priceRows = await tx
      .select()
      .from(prices)
      .where(
        inArray(
          prices.instrumentId,
          facts.holdings.map((h) => h.instrumentId),
        ),
      )
      .orderBy(asc(prices.date));
    const firstPrice = priceRows[0]?.date ?? until;
    const days = goBack(
      // Without a payment on record, the cash of the past would be what was paid in later.
      { date: until, held: facts.held, cash: facts.hasPayments ? facts.cash : null },
      facts.units,
      facts.money,
      facts.since > firstPrice ? facts.since : firstPrice,
    );
    const priceOf = seriesBy(priceRows, (p) => p.instrumentId);
    const rates = seriesBy(
      await tx.select().from(fxRates).orderBy(asc(fxRates.date)),
      (r) => r.currency,
    );

    const heldRows: (typeof holdingValues.$inferInsert)[] = [];
    const valueRows = afterSplits(days, priceRows, facts.splits).flatMap(({ date, held, cash }) => {
      const rows = [...held].map(([instrumentId, quantity]) => {
        const price = priceOf.get(instrumentId)?.on(date, MAX_PRICE_AGE_DAYS) ?? null;
        const valueMinor = price && worth(quantity, price, currency, ratesOn(rates, date));
        return {
          accountId,
          instrumentId,
          date,
          quantity: scaledToDecimal(quantity),
          costMinor: null,
          valueMinor,
        };
      });
      if (rows.some((r) => r.valueMinor === null)) return [];
      heldRows.push(...rows);
      const invested = rows.reduce((sum, r) => sum + (r.valueMinor ?? 0), 0);
      const source = 'prices' as const;
      return [{ accountId, date, valueMinor: invested + (cash ?? 0), cashMinor: cash, source }];
    });

    const before = and(eq(dailyValues.accountId, accountId), lt(dailyValues.date, until));
    const stored = await tx.select().from(dailyValues).where(before).orderBy(asc(dailyValues.date));
    const taken = new Set(stored.filter((v) => v.source !== 'prices').map((v) => v.date));
    const same = (rows: typeof valueRows) =>
      rows.map((v) => `${v.date} ${v.valueMinor} ${v.cashMinor}`).join();
    // This runs every hour, and mostly nothing is new.
    if (
      same(valueRows.filter((v) => !taken.has(v.date))) ===
      same(
        stored
          .filter((v) => v.source === 'prices')
          .map((v) => ({ ...v, source: 'prices' as const })),
      )
    ) {
      return;
    }
    await tx.delete(dailyValues).where(and(before, eq(dailyValues.source, 'prices')));
    for (const rows of chunks(valueRows)) {
      await tx.insert(dailyValues).values(rows).onConflictDoNothing();
    }
    await tx
      .delete(holdingValues)
      .where(and(eq(holdingValues.accountId, accountId), lt(holdingValues.date, until)));
    for (const rows of chunks(heldRows)) await tx.insert(holdingValues).values(rows);
  });
}

/**
 * What the past values of an account need prices for, when the price service still has them:
 * `oldest` is the first day it gives. Prices asked for on `until` or later are enough.
 */
export async function pastHoldings(
  db: Database,
  accountId: string,
  oldest: string,
): Promise<(PastHolding & { until: string })[]> {
  const facts = await readFacts(db, accountId);
  if (facts === null || facts.until <= oldest) return [];
  return facts.holdings.map((h) => ({ ...h, until: facts.until }));
}

/** What to say about the worked-out values of an account from `from` on. Null: there are none. */
export async function describePast(
  db: Database,
  accountId: string,
  from: string | null,
): Promise<PastValues | null> {
  const facts = await readFacts(db, accountId);
  if (facts === null) return null;
  const { until, units } = facts;
  if (from !== null && from >= until) return null;
  const [first] = await db
    .select({ date: dailyValues.date, cash: dailyValues.cashMinor })
    .from(dailyValues)
    .where(
      and(
        eq(dailyValues.accountId, accountId),
        eq(dailyValues.source, 'prices'),
        lt(dailyValues.date, until),
      ),
    )
    .orderBy(asc(dailyValues.date))
    .limit(1);
  const ids = facts.holdings.map((h) => h.instrumentId);
  const priced = new Set(
    (
      await db
        .selectDistinct({ id: prices.instrumentId })
        .from(prices)
        .where(inArray(prices.instrumentId, ids))
    ).map((p) => p.id),
  );
  const ordered = new Map<string, bigint>();
  for (const { instrumentId, change } of units) {
    ordered.set(instrumentId, (ordered.get(instrumentId) ?? 0n) + change);
  }
  const names = await db
    .select({ id: instruments.id, name: instruments.name })
    .from(instruments)
    .where(inArray(instruments.id, ids))
    .orderBy(asc(instruments.name));
  const namesOf = (fits: (id: string) => boolean) =>
    names.filter((n) => fits(n.id)).map((n) => n.name);
  return {
    accountId,
    from: first?.date ?? null,
    until,
    unpriced: namesOf((id) => !priced.has(id)),
    estimated: namesOf((id) => (ordered.get(id) ?? 0n) !== (facts.held.get(id) ?? 0n)),
    withoutCash: first !== undefined && first.cash === null,
  };
}
