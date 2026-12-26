import { londonDay, remindersOf, taxYearOf, type ReminderList } from '@finance/core';
import { readAllowances } from './allowances';
import { readBills } from './bills';
import type { Database } from './client';
import { problemOf, readConnections } from './connections';
import { readOpenGaps } from './gaps';
import { readSavers } from './savers';

/** What the person has to do something about soon. Nothing of it is stored. */
export async function readReminders(
  db: Database,
  today: string,
  isReading: (connectionId: string) => boolean,
): Promise<ReminderList> {
  const { summary } = await readAllowances(db, taxYearOf(today), today);
  const { savers } = await readSavers(db);
  const connections = (await readConnections(db)).map((row) => ({
    id: row.id,
    name: row.label,
    problem: problemOf(row),
    accessEndsOn: row.accessEndsAt === null ? null : londonDay(row.accessEndsAt),
  }));
  const bills = await readBills(db, today);
  const gaps = await readOpenGaps(db, isReading);
  return {
    reminders: remindersOf({ allowances: summary, savers, connections, bills, gaps }, today),
  };
}
