import {
  findGap,
  givesFiles,
  isExternalFlow,
  londonDay,
  tracksGrowth,
  type HistoryGap,
} from '@finance/core';
import { asc, eq, inArray } from 'drizzle-orm';
import { historyRead } from '../providers/account-history';
import type { Database } from './client';
import { listPositions } from './holdings';
import { isFromFiles } from './record';
import { accounts, cashFlows, connections, instruments, orders, shareMoves } from './schema/index';

/* What is missing from the history of an account. The rules are in core's gaps.ts. */

type IsReading = (connectionId: string) => boolean;
type AccountRow = typeof accounts.$inferSelect;

/** What "no reminder of this" is kept as: another gap is worth a new one. */
const keyOf = ({ units, costs, payments }: Omit<HistoryGap, 'dismissed'>) =>
  JSON.stringify([units, costs, payments]);

/** False while the provider still gives more: what is missing now may come by itself. */
async function isWhole(db: Database, account: AccountRow, isReading: IsReading): Promise<boolean> {
  const { connectionId, externalId } = account;
  if (connectionId === null) return true;
  if (isReading(connectionId)) return false;
  const [connection] = await db
    .select({ cursor: connections.cursor })
    .from(connections)
    .where(eq(connections.id, connectionId));
  return historyRead(connection?.cursor ?? null, externalId);
}

async function gapOf(
  db: Database,
  account: AccountRow,
  isReading: IsReading,
): Promise<HistoryGap | null> {
  const { id, institution, type, holdingsOn } = account;
  if (!givesFiles(institution) || !tracksGrowth(type)) return null;
  if (!(await isWhole(db, account, isReading))) return null;
  const made = await db.select().from(orders).where(eq(orders.accountId, id));
  const moves = await db.select().from(shareMoves).where(eq(shareMoves.accountId, id));
  const flows = await db.select().from(cashFlows).where(eq(cashFlows.accountId, id));
  const positions = await listPositions(db, { accountId: id });
  const dated = made.map((o) => ({ ...o, date: londonDay(o.executedAt) }));
  const signed = dated.map(({ instrumentId, date, side, quantity }) => ({
    instrumentId,
    date,
    quantity: side === 'buy' ? quantity : `-${quantity}`,
  }));
  const first = (days: readonly string[]) => [...days].sort()[0] ?? null;
  const found = findGap({
    institution,
    held:
      account.connectionId === null && (await isFromFiles(db, id))
        ? null
        : new Map(positions.map((p) => [p.instrumentId, p.quantity])),
    withoutCost: positions.filter((p) => p.cost === null).map((p) => p.instrumentId),
    // What came after the holdings were read is not in them yet.
    units: [...signed, ...moves].filter((u) => holdingsOn === null || u.date <= holdingsOn),
    firstBuy: first(dated.filter((o) => o.side === 'buy').map((o) => o.date)),
    firstPaid: first(
      flows.filter((f) => isExternalFlow(f.kind) && f.amountMinor > 0).map((f) => f.date),
    ),
  });
  if (found === null) return null;
  const ids = [...found.units.map((u) => u.instrumentId), ...found.costs];
  const names = new Map(
    (
      await db
        .select({ id: instruments.id, name: instruments.name })
        .from(instruments)
        .where(inArray(instruments.id, ids))
    ).map((i) => [i.id, i.name]),
  );
  const nameOf = (instrumentId: string) => names.get(instrumentId) ?? '';
  const gap = {
    units: found.units
      .map(({ instrumentId, ...unit }) => ({ name: nameOf(instrumentId), ...unit }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.side.localeCompare(b.side)),
    costs: found.costs.map(nameOf).sort(),
    payments: found.payments,
  };
  return { ...gap, dismissed: account.gapDismissed === keyOf(gap) };
}

/** Null when nothing is missing, or no such account. */
export async function readGap(
  db: Database,
  accountId: string,
  isReading: IsReading,
): Promise<HistoryGap | null> {
  const [account] = await db.select().from(accounts).where(eq(accounts.id, accountId));
  return account === undefined ? null : gapOf(db, account, isReading);
}

/** The accounts with a gap that the person has not put aside, oldest account first. */
export async function readOpenGaps(db: Database, isReading: IsReading) {
  const rows = await db.select().from(accounts).orderBy(asc(accounts.createdAt), asc(accounts.id));
  const open: { accountId: string; account: string }[] = [];
  for (const row of rows) {
    const gap = await gapOf(db, row, isReading);
    if (gap !== null && !gap.dismissed) open.push({ accountId: row.id, account: row.name });
  }
  return open;
}

/** Stops the reminder until something else is missing. False when nothing is missing now. */
export async function dismissGap(db: Database, accountId: string): Promise<boolean> {
  const gap = await readGap(db, accountId, () => false);
  if (gap === null) return false;
  await db
    .update(accounts)
    .set({ gapDismissed: keyOf(gap) })
    .where(eq(accounts.id, accountId));
  return true;
}
