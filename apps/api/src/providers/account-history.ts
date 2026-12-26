import { z } from 'zod';
import type { AccountData, HistoryContext, HistoryPart } from './types';

/** Looks this far back again: brokers list some transactions days late. */
const OVERLAP_MS = 30 * 86_400_000;

/**
 * `readTo` is when each account was last read to its end; `left` has the accounts that a read
 * under way still has to do.
 */
const Cursor = z.object({
  readTo: z.record(z.string(), z.number()),
  left: z.array(z.string()).nullable(),
  /** Which version of the provider's code read it. */
  version: z.number().default(1),
});

/** True once a read of the account's history came to its end. `cursor` is the connection's. */
export function historyRead(cursor: unknown, externalId: string | null): boolean {
  const stored = Cursor.safeParse(cursor);
  if (!stored.success || externalId === null) return cursor !== null;
  return stored.data.readTo[externalId] !== undefined;
}

/** What was read of one account. `complete` is false while the provider still collects more. */
export interface AccountHistory {
  data: AccountData;
  complete: boolean;
}

/**
 * One account in each part of a history, for a key that reads several. `read` gets the first day to
 * ask for, or null for everything, and returns null for an account that cannot be read now.
 * Raise `version` when the code reads something it left out before: everything is then read again.
 */
export async function accountByAccount(
  context: HistoryContext,
  read: (externalId: string, from: string | null) => Promise<AccountHistory | null>,
  version = 1,
): Promise<HistoryPart> {
  const stored = Cursor.safeParse(context.cursor);
  const before = stored.success && stored.data.version === version ? stored.data : null;
  const readTo = before?.readTo ?? {};
  const left = before?.left ?? null;
  const [externalId, ...rest] = left ?? context.accounts.map((a) => a.externalId);
  const last = externalId === undefined ? undefined : readTo[externalId];
  const from = last === undefined ? null : new Date(last - OVERLAP_MS).toISOString().slice(0, 10);
  const history = externalId === undefined ? null : await read(externalId, from);
  return {
    accounts:
      externalId === undefined || history === null ? [] : [{ externalId, data: history.data }],
    cursor: {
      readTo:
        externalId !== undefined && history?.complete === true
          ? { ...readTo, [externalId]: context.now.getTime() }
          : readTo,
      left: rest.length === 0 ? null : rest,
      version,
    },
    more: rest.length > 0,
  };
}
