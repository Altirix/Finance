import {
  accountGroupOf,
  HOME_CURRENCY,
  listIsin,
  overlapOf,
  tracksGrowth,
  type FundList,
  type OverlapAnswer,
  type OverlapPart,
  type StandInChange,
} from '@finance/core';
import { eq, inArray } from 'drizzle-orm';
import { listAccounts } from './accounts';
import type { Database } from './client';
import { listPositions } from './holdings';
import { accounts, fundLists, instruments, priceListings, standIns } from './schema/index';

const KINDS = { etf: 'fund', fund: 'fund', other: 'fund', share: 'share', bond: 'bond' } as const;

/**
 * Everything in pounds that can be looked through, the largest first: each fund and share once
 * for all accounts, and the pensions and investment accounts of which only the value is known.
 */
export async function readParts(db: Database): Promise<OverlapPart[]> {
  const chosen = await db.select().from(standIns);
  const isins = await db
    .select({ id: instruments.id, own: instruments.isin, listed: priceListings.isin })
    .from(instruments)
    .leftJoin(priceListings, eq(priceListings.instrumentId, instruments.id));
  const isinOf = new Map(isins.map((i) => [i.id, i.own ?? i.listed]));
  const parts = new Map<string, OverlapPart>();
  const positions = await listPositions(db);
  for (const { kind, currency, value, instrumentId: id, name } of positions) {
    if (kind === 'crypto' || currency !== HOME_CURRENCY || value === null) continue;
    const part = parts.get(id) ?? {
      id,
      of: 'holding',
      kind: KINDS[kind],
      name,
      isin: isinOf.get(id)?.toUpperCase() ?? null,
      value: 0,
      standIn: chosen.find((c) => c.instrumentId === id)?.standIn ?? null,
    };
    parts.set(id, { ...part, value: part.value + value });
  }
  const withHoldings = new Set(positions.map((p) => p.accountId));
  for (const { id, name, type, currency, latest } of await listAccounts(db)) {
    if (withHoldings.has(id) || currency !== HOME_CURRENCY || latest === null) continue;
    if (!tracksGrowth(type) || type === 'isa_cash' || accountGroupOf(type) === 'crypto') continue;
    const standIn = chosen.find((c) => c.accountId === id)?.standIn ?? null;
    parts.set(id, {
      id,
      of: 'account',
      kind: 'fund',
      name,
      isin: null,
      value: latest.amount,
      standIn,
    });
  }
  return [...parts.values()].filter((p) => p.value > 0).sort((a, b) => b.value - a.value);
}

/** The lists stored for the funds in `parts`, and for the funds inside those. */
async function readLists(db: Database, parts: readonly OverlapPart[]) {
  const lists = new Map<string, FundList>();
  const wanted = new Set<string>();
  const funds = parts.filter((p) => p.kind === 'fund').map(listIsin);
  let next = funds.filter((isin) => isin !== null);
  while (next.length > 0) {
    for (const isin of next) wanted.add(isin);
    const rows = await db.select().from(fundLists).where(inArray(fundLists.isin, next));
    const inner = rows.flatMap(({ isin, asOf, lines }) => {
      if (asOf === null || lines === null) return [];
      lists.set(isin, { asOf, lines });
      return lines.flatMap((l) => (l.kind === 'fund' && l.isin !== null ? l.isin : []));
    });
    next = [...new Set(inner)].filter((isin) => !wanted.has(isin));
  }
  return { lists, wanted };
}

/** The ISIN of every fund whose list is of use. */
export const wantedLists = async (
  db: Database,
  parts: readonly OverlapPart[],
): Promise<string[]> => [...(await readLists(db, parts)).wanted];

export async function readOverlap(db: Database): Promise<OverlapAnswer> {
  const parts = await readParts(db);
  const { lists } = await readLists(db, parts);
  const asked = await db.select({ isin: fundLists.isin }).from(fundLists);
  const known = new Set(asked.map((a) => a.isin));
  return {
    ...overlapOf(parts, lists),
    parts: parts
      .filter((part) => part.kind === 'fund')
      .map((part) => {
        const { id, of, name, value, standIn } = part;
        const isin = listIsin(part);
        const asOf = isin === null ? null : (lists.get(isin)?.asOf ?? null);
        return { id, of, name, value, standIn, asOf, waiting: isin !== null && !known.has(isin) };
      }),
  };
}

/** Sets or clears whose list is used. False: there is no such holding or account. */
export async function setStandIn(db: Database, change: StandInChange): Promise<boolean> {
  const { of, id, standIn } = change;
  const table = of === 'holding' ? instruments : accounts;
  const owner = of === 'holding' ? { instrumentId: id } : { accountId: id };
  const target = of === 'holding' ? standIns.instrumentId : standIns.accountId;
  const [found] = await db.select({ id: table.id }).from(table).where(eq(table.id, id));
  if (found === undefined) return false;
  if (standIn === null) await db.delete(standIns).where(eq(target, id));
  else {
    await db
      .insert(standIns)
      .values({ ...owner, standIn })
      .onConflictDoUpdate({ target, set: { standIn } });
  }
  return true;
}
