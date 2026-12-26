import { daysBetween, londonDay, type ImportName, type ImportReport } from '@finance/core';
import { eq, inArray } from 'drizzle-orm';
import type { Transaction } from '../db/client';
import { cashFlows, holdings, instruments, orders, shareMoves } from '../db/schema/index';
import { joinInstruments, namedByFile } from '../prices/listings';

/*
 * AJ Bell's files call a holding "EXAMPLE DEVICES INC COM USD0.01" and a connection calls it
 * "Example Devices, Inc.". Nothing but the name and the orders tells that they are one.
 * Robinhood's files have the ticker, which tells it better.
 */

/** Words that say what kind of paper it is, and not whose. */
const FILLER = new Set(
  'THE INC INCORPORATED CORP CORPORATION CO COMPANY PLC LTD LIMITED AG NV SA COM COMMON STK STOCK SHARES SHS ORD ORDINARY NPV UCITS ETF'.split(
    ' ',
  ),
);
const wordsOf = (name: string) =>
  name
    .toUpperCase()
    .replace(/[.'’]/g, '')
    .split(/[^A-Z0-9&]+/)
    // "USD0.01" is what a share says on paper.
    .filter((word) => word !== '' && !FILLER.has(word) && !/^(USD|GBP|EUR|GBX)?\d+P?$/.test(word));

/** True when one name is the other with something after it. */
export function isSameName(a: string, b: string): boolean {
  const [short = [], long = []] = [wordsOf(a), wordsOf(b)].sort((x, y) => x.length - y.length);
  return short.length > 0 && short.every((word, i) => word === long[i]);
}

export interface NamedOrder {
  instrumentId: string;
  side: string;
  quantity: string;
  total: number;
  date: string;
}

const ORDER_DAYS = 5;
/** One order in both: the pounds differ by the exchange rate and the fees. */
const isSameOrder = (a: NamedOrder, b: NamedOrder) =>
  a.side === b.side &&
  a.quantity === b.quantity &&
  Math.abs(daysBetween(a.date, b.date)) <= ORDER_DAYS &&
  Math.abs(a.total - b.total) * 20 <= Math.max(a.total, b.total);

type Named = ImportReport['known'][number];

/** What a name in a file most likely stands for. Null when nothing or more than one fits. */
export function guessName(
  name: string,
  mine: readonly NamedOrder[],
  known: readonly Named[],
  theirs: readonly NamedOrder[],
): string | null {
  const only = (ids: readonly string[]) => {
    const [id, ...others] = new Set(ids);
    return id !== undefined && others.length === 0 ? id : null;
  };
  const traded = theirs.filter((b) => mine.some((a) => isSameOrder(a, b)));
  return (
    only(traded.map((o) => o.instrumentId)) ??
    only(known.filter((k) => isSameName(name, k.name)).map((k) => k.instrumentId))
  );
}

/**
 * Joins the names of the files with the holdings of the connection: as the person `chose`, else as
 * guessed. Returns every name that the connection does not know, with what it now stands for.
 */
export async function joinNames(
  tx: Transaction,
  accountId: string,
  chosen: readonly ImportName[],
): Promise<Pick<ImportReport, 'names' | 'known'>> {
  const made = await tx.select().from(orders).where(eq(orders.accountId, accountId));
  const moved = await tx.select().from(shareMoves).where(eq(shareMoves.accountId, accountId));
  const flows = await tx.select().from(cashFlows).where(eq(cashFlows.accountId, accountId));
  const held = await tx.select().from(holdings).where(eq(holdings.accountId, accountId));
  const rows = [...made, ...moved, ...flows];
  const idsFrom = (source: string) =>
    rows.flatMap((r) => (r.source === source && r.instrumentId !== null ? [r.instrumentId] : []));
  const knownIds = new Set([...held.map((h) => h.instrumentId), ...idsFrom('connection')]);
  const newIds = new Set(idsFrom('file').filter((id) => !knownIds.has(id)));
  const read = await tx
    .select({
      id: instruments.id,
      name: instruments.name,
      key: instruments.key,
      symbol: instruments.symbol,
    })
    .from(instruments)
    .where(inArray(instruments.id, [...knownIds, ...newIds]))
    .orderBy(instruments.name, instruments.id);
  const known = read
    .filter((i) => knownIds.has(i.id))
    .map(({ id, name }) => ({ instrumentId: id, name }));
  const ordersOf = (source: string) =>
    made
      .filter((o) => o.source === source)
      .map((o) => ({ ...o, total: o.totalMinor, date: londonDay(o.executedAt) }));
  const theirs = ordersOf('connection');

  const names: ImportName[] = [];
  for (const { id, name, key, symbol } of read) {
    // One with an ISIN is the same everywhere.
    if (!newIds.has(id) || !namedByFile(key)) continue;
    const choice = chosen.find((c) => c.name === name);
    const mine = ordersOf('file').filter((o) => o.instrumentId === id);
    const listed = read.filter((i) => knownIds.has(i.id) && symbol !== null && i.symbol === symbol);
    const guessed =
      listed.length === 1 && listed[0] !== undefined
        ? listed[0].id
        : guessName(name, mine, known, theirs);
    const into = choice === undefined ? guessed : choice.into;
    const joined =
      into !== null && knownIds.has(into) && (await joinInstruments(tx, id, into)) ? into : null;
    names.push({ name, into: joined });
  }
  return { names, known };
}
