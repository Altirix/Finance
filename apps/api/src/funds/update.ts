import { addDays, londonDay, type FundList } from '@finance/core';
import { inArray } from 'drizzle-orm';
import type { Database } from '../db/client';
import { readParts, wantedLists } from '../db/overlap';
import { fundLists } from '../db/schema/index';
import type { Log } from '../log';
import { ConnectorError } from '../providers/types';
import { ishares } from './ishares';
import type { FundContext, FundManager } from './source';
import { vanguard } from './vanguard';

/** Managers publish a new list every day or every month, and it changes little. */
const READ_AGAIN_DAYS = 7;
/** A fund that no manager knew is asked for again after this many days. */
const SEARCH_AGAIN_DAYS = 30;

export interface FundDeps {
  db: Database;
  log: Log;
  now: () => Date;
  fetch: typeof fetch;
}

type Stored = Pick<typeof fundLists.$inferSelect, 'checkedOn' | 'failed' | 'lines'>;

function isDue({ checkedOn, failed, lines }: Stored, today: string): boolean {
  if (failed) return checkedOn < today;
  return checkedOn <= addDays(today, lines === null ? -SEARCH_AGAIN_DAYS : -READ_AGAIN_DAYS);
}

/** The first manager that has the fund. `failed`: none has it, and one of them did not answer. */
async function ask(
  managers: readonly FundManager[],
  isin: string,
  log: Log,
): Promise<{ list: FundList | null; failed: boolean }> {
  let failed = false;
  for (const manager of managers) {
    try {
      const list = await manager.read(isin);
      if (list !== null) return { list, failed: false };
    } catch (error) {
      if (!(error instanceof ConnectorError)) throw error;
      log('warn', `a fund list was not read: ${error.message}`);
      failed = true;
    }
  }
  return { list: null, failed };
}

/**
 * The job that reads what the funds hold, those inside other funds too. It may run as often as
 * wanted: a fund is asked for once a week, and the next day after a failure. An old list stays
 * until there is a new one.
 */
export function fundJob({ db, log, now, fetch: fetchIt }: FundDeps): () => Promise<void> {
  return async () => {
    const context: FundContext = { fetch: fetchIt, signal: new AbortController().signal };
    const managers = [vanguard(context), ishares(context)];
    const today = londonDay(now());
    const parts = await readParts(db);
    const seen = new Set<string>();
    // A list that was read can name more funds to read.
    for (;;) {
      const next = (await wantedLists(db, parts)).filter((isin) => !seen.has(isin));
      if (next.length === 0) return;
      const rows = await db.select().from(fundLists).where(inArray(fundLists.isin, next));
      const stored = new Map(rows.map((row) => [row.isin, row]));
      for (const isin of next) {
        seen.add(isin);
        const row = stored.get(isin);
        if (row !== undefined && !isDue(row, today)) continue;
        const { list, failed } = await ask(managers, isin, log);
        const set = {
          checkedOn: today,
          failed,
          ...(list === null ? {} : { asOf: list.asOf, lines: [...list.lines] }),
        };
        await db
          .insert(fundLists)
          .values({ isin, ...set })
          .onConflictDoUpdate({ target: fundLists.isin, set });
      }
    }
  };
}
