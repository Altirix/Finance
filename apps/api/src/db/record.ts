import type { DataSource } from '@finance/core';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { instrumentKey } from '../providers/instrument-key';
import type { AccountData, ProviderInstrument } from '../providers/types';
import type { Database, Transaction } from './client';
import {
  accounts,
  bankPayments,
  cashBalances,
  cashFlows,
  dailyValues,
  holdings,
  holdingValues,
  instrumentAliases,
  instruments,
  orders,
  shareMoves,
} from './schema/index';

/** Rows in one statement: Postgres takes at most 65,535 parameters. */
const CHUNK = 1000;

export function chunks<T>(rows: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += CHUNK) out.push(rows.slice(i, i + CHUNK));
  return out;
}

/** The last row wins for each key: one statement may not touch the same row twice. */
const lastByKey = <T>(rows: readonly T[], key: (row: T) => string): T[] => [
  ...new Map(rows.map((row) => [key(row), row])).values(),
];

export class RecordError extends Error {
  override name = 'RecordError';
}

/**
 * Stores what a provider or a file said about one account, all of it or none. Running it again
 * with the same data changes nothing:
 *
 * - a day's value replaces the stored one, unless that was typed in by hand;
 * - holdings replace the current list, unless a newer day is already stored;
 * - orders, moved units and cash flows are found again by their `ref`; a cash flow corrected by hand stays;
 * - so are a bank's payments, and the category the person picked for one stays.
 *
 * `provider` is the id of the connector or file reader.
 */
export async function recordAccountData(
  db: Database,
  target: { accountId: string; provider: string; source: Exclude<DataSource, 'manual'> },
  data: AccountData,
): Promise<void> {
  const { accountId, provider, source } = target;
  await db.transaction(async (tx) => {
    // The lock makes two reads of one account wait for each other.
    const [account] = await tx
      .select()
      .from(accounts)
      .where(eq(accounts.id, accountId))
      .for('update');
    if (account === undefined) throw new RecordError('The account no longer exists');
    if (account.currency !== data.currency) {
      throw new RecordError(`The account is in ${account.currency}, the data in ${data.currency}`);
    }

    const idOf = await storeInstruments(tx, provider, data);

    const values = (data.values ?? []).map((v) => ({
      accountId,
      date: v.date,
      valueMinor: v.total,
      cashMinor: v.cash,
      source,
    }));
    for (const rows of chunks(lastByKey(values, (v) => v.date))) {
      await tx
        .insert(dailyValues)
        .values(rows)
        .onConflictDoUpdate({
          target: [dailyValues.accountId, dailyValues.date],
          set: {
            valueMinor: sql`excluded.value_minor`,
            cashMinor: sql`excluded.cash_minor`,
            source: sql`excluded.source`,
          },
          setWhere: ne(dailyValues.source, 'manual'),
        });
    }

    if (data.holdings !== undefined) {
      const { date, items } = data.holdings;
      const held = items.map((h) => ({
        accountId,
        instrumentId: idOf(h.instrument),
        quantity: h.quantity,
        costMinor: h.cost,
        valueMinor: h.value,
      }));
      if (new Set(held.map((h) => h.instrumentId)).size !== held.length) {
        // Dropping or adding up lots here would hide a mistake of the provider's code.
        throw new RecordError('The holdings list one instrument twice');
      }
      await tx
        .delete(holdingValues)
        .where(and(eq(holdingValues.accountId, accountId), eq(holdingValues.date, date)));
      for (const rows of chunks(held)) {
        await tx.insert(holdingValues).values(rows.map((h) => ({ ...h, date })));
      }
      if (account.holdingsOn === null || account.holdingsOn <= date) {
        await tx.delete(holdings).where(eq(holdings.accountId, accountId));
        for (const rows of chunks(held)) await tx.insert(holdings).values(rows);
        await tx.update(accounts).set({ holdingsOn: date }).where(eq(accounts.id, accountId));
      }
    }

    const balances = (data.cashBalances ?? []).map((b) => ({
      accountId,
      date: b.date,
      amountMinor: b.amount,
    }));
    for (const rows of chunks(lastByKey(balances, (b) => b.date))) {
      await tx
        .insert(cashBalances)
        .values(rows)
        .onConflictDoUpdate({
          target: [cashBalances.accountId, cashBalances.date],
          set: { amountMinor: sql`excluded.amount_minor` },
        });
    }

    const orderRows = (data.orders ?? []).map((o) => ({
      accountId,
      instrumentId: idOf(o.instrument),
      ref: o.ref,
      side: o.side,
      executedAt: o.executedAt,
      quantity: o.quantity,
      unitPrice: o.unitPrice,
      priceCurrency: o.priceCurrency,
      totalMinor: o.total,
      feesMinor: o.fees,
      source,
    }));
    for (const rows of chunks(lastByKey(orderRows, (o) => o.ref))) {
      await tx
        .insert(orders)
        .values(rows)
        .onConflictDoUpdate({
          target: [orders.accountId, orders.ref],
          set: {
            instrumentId: sql`excluded.instrument_id`,
            side: sql`excluded.side`,
            executedAt: sql`excluded.executed_at`,
            quantity: sql`excluded.quantity`,
            unitPrice: sql`excluded.unit_price`,
            priceCurrency: sql`excluded.price_currency`,
            totalMinor: sql`excluded.total_minor`,
            feesMinor: sql`excluded.fees_minor`,
            source: sql`excluded.source`,
          },
        });
    }

    const moveRows = (data.shareMoves ?? []).map((m) => ({
      accountId,
      ref: m.ref,
      instrumentId: idOf(m.instrument),
      kind: m.kind,
      date: m.date,
      quantity: m.quantity,
      source,
    }));
    for (const rows of chunks(lastByKey(moveRows, (m) => m.ref))) {
      await tx
        .insert(shareMoves)
        .values(rows)
        .onConflictDoUpdate({
          target: [shareMoves.accountId, shareMoves.ref],
          set: {
            instrumentId: sql`excluded.instrument_id`,
            kind: sql`excluded.kind`,
            date: sql`excluded.date`,
            quantity: sql`excluded.quantity`,
            source: sql`excluded.source`,
          },
        });
    }

    const flowRows = (data.cashFlows ?? []).map((f) => ({
      accountId,
      ref: f.ref,
      kind: f.kind,
      date: f.date,
      amountMinor: f.amount,
      instrumentId: f.instrument === null ? null : idOf(f.instrument),
      note: f.note,
      source,
    }));
    for (const rows of chunks(lastByKey(flowRows, (f) => f.ref))) {
      await tx
        .insert(cashFlows)
        .values(rows)
        .onConflictDoUpdate({
          target: [cashFlows.accountId, cashFlows.ref],
          set: {
            kind: sql`excluded.kind`,
            date: sql`excluded.date`,
            amountMinor: sql`excluded.amount_minor`,
            instrumentId: sql`excluded.instrument_id`,
            note: sql`excluded.note`,
            source: sql`excluded.source`,
          },
          setWhere: ne(cashFlows.source, 'manual'),
        });
    }

    const paymentRows = (data.bankPayments ?? []).map((p) => ({
      accountId,
      ref: p.ref,
      date: p.date,
      amountMinor: p.amount,
      payee: p.payee,
      detail: p.detail,
      bankCategory: p.category,
    }));
    for (const rows of chunks(lastByKey(paymentRows, (p) => p.ref))) {
      await tx
        .insert(bankPayments)
        .values(rows)
        .onConflictDoUpdate({
          target: [bankPayments.accountId, bankPayments.ref],
          set: {
            date: sql`excluded.date`,
            amountMinor: sql`excluded.amount_minor`,
            payee: sql`excluded.payee`,
            detail: sql`excluded.detail`,
            bankCategory: sql`excluded.bank_category`,
          },
        });
    }
  });
}

/** True when values, orders, payments or other cash flows of the account came from this source. */
export async function hasDataFrom(
  db: Database,
  accountId: string,
  source: Exclude<DataSource, 'manual'>,
): Promise<boolean> {
  for (const table of [orders, cashFlows, dailyValues]) {
    const found = await db
      .select({ source: table.source })
      .from(table)
      .where(and(eq(table.accountId, accountId), eq(table.source, source)))
      .limit(1);
    if (found.length > 0) return true;
  }
  return false;
}

/**
 * True when files are all that the account has, so its holdings are worked out from their orders.
 * Beside a connection, files only fill in what it did not give.
 */
export const isFromFiles = async (db: Database, accountId: string): Promise<boolean> =>
  (await hasDataFrom(db, accountId, 'file')) && !(await hasDataFrom(db, accountId, 'connection'));

/** Stores the instruments the data names, and returns how to find the row of each. */
async function storeInstruments(
  tx: Transaction,
  provider: string,
  data: AccountData,
): Promise<(instrument: ProviderInstrument) => string> {
  const named = [
    ...(data.holdings?.items ?? []).map((h) => h.instrument),
    ...(data.orders ?? []).map((o) => o.instrument),
    ...(data.shareMoves ?? []).map((m) => m.instrument),
    ...(data.cashFlows ?? []).flatMap((f) => (f.instrument === null ? [] : [f.instrument])),
  ];
  const wanted = lastByKey(
    named.map((i) => {
      const key = instrumentKey(provider, i);
      const isin = key.startsWith('isin:') ? key.slice('isin:'.length) : null;
      return { key, kind: i.kind, name: i.name, symbol: i.symbol, isin };
    }),
    (row) => row.key,
    // Sorted, so two accounts read at once lock shared instruments in the same order.
  ).sort((a, b) => (a.key < b.key ? -1 : 1));
  const ids = new Map<string, string>();
  for (const rows of chunks(wanted)) {
    const keys = rows.map((r) => r.key);
    const joined = await tx
      .select({ id: instrumentAliases.instrumentId, key: instrumentAliases.key })
      .from(instrumentAliases)
      .where(inArray(instrumentAliases.key, keys));
    for (const row of joined) ids.set(row.key, row.id);
    const own = rows.filter((r) => !ids.has(r.key));
    if (own.length === 0) continue;
    // The first name an instrument got stays: two providers would otherwise swap it every day.
    await tx.insert(instruments).values(own).onConflictDoNothing({ target: instruments.key });
    const found = await tx
      .select({ id: instruments.id, key: instruments.key })
      .from(instruments)
      .where(
        inArray(
          instruments.key,
          own.map((r) => r.key),
        ),
      );
    for (const row of found) ids.set(row.key, row.id);
  }
  return (instrument) => {
    const id = ids.get(instrumentKey(provider, instrument));
    if (id === undefined) throw new Error('An instrument was not stored');
    return id;
  };
}
