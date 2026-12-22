import { z } from 'zod';
import { POUNDS } from './numbers';
import type { AccountData, Connector, HistoryContext } from './types';

interface Period {
  /** Everything before this moment was read already: 0 on the first read. */
  from: number;
  /** When this read began. */
  top: number;
}

interface Part extends Pick<AccountData, 'orders' | 'cashFlows'> {
  /** Where the next part goes on, or null when all of the period was read. */
  next: unknown;
}

/**
 * The history of a connection with one account in pounds, read from new to old in parts. `Place` is
 * where a part ended. A later read looks `overlap` milliseconds further back than the last one.
 */
export function readInParts<P>(
  Place: z.ZodType<P>,
  overlap: number,
  readPart: (context: HistoryContext, place: P | null, period: Period) => Promise<Part>,
): NonNullable<Connector['readHistory']> {
  const Cursor = z.object({
    readTo: z.number().nullable(),
    walk: z.object({ top: z.number(), place: Place }).nullable(),
  });
  return async (context) => {
    const [account] = context.accounts;
    if (account === undefined) return { accounts: [], cursor: context.cursor, more: false };
    const { readTo, walk } = Cursor.safeParse(context.cursor).data ?? { readTo: null, walk: null };
    const top = walk?.top ?? context.now.getTime();
    const from = readTo === null ? 0 : readTo - overlap;
    const { next, ...data } = await readPart(context, walk?.place ?? null, { from, top });
    return {
      accounts: [{ externalId: account.externalId, data: { currency: POUNDS, ...data } }],
      cursor: {
        readTo: next === null ? top : readTo,
        walk: next === null ? null : { top, place: next },
      },
      more: next !== null,
    };
  };
}
