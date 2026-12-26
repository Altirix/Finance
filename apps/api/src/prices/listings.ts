import {
  normalizeDecimal,
  type AccountPrices,
  type ListingChosen,
  type PriceListing,
} from '@finance/core';
import { and, asc, desc, eq, ne, or } from 'drizzle-orm';
import type { Database } from '../db/client';
import {
  accounts,
  cashFlows,
  fundCharges,
  holdings,
  holdingValues,
  instrumentAliases,
  instruments,
  orders,
  priceListings,
  prices,
  shareMoves,
} from '../db/schema/index';
import { FILE_READERS } from '../providers/registry';

/** Where the price of each holding comes from. Null: no such account. */
export async function readAccountPrices(
  db: Database,
  accountId: string,
  ready: boolean,
): Promise<AccountPrices | null> {
  const [account] = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(eq(accounts.id, accountId));
  if (account === undefined) return null;
  const newest = db
    .selectDistinctOn([prices.instrumentId])
    .from(prices)
    .orderBy(prices.instrumentId, desc(prices.date))
    .as('newest');
  const rows = await db
    .select({
      instrumentId: instruments.id,
      name: instruments.name,
      listing: priceListings.code,
      date: newest.date,
      price: newest.price,
      currency: newest.currency,
    })
    .from(holdings)
    .innerJoin(instruments, eq(instruments.id, holdings.instrumentId))
    .leftJoin(priceListings, eq(priceListings.instrumentId, instruments.id))
    .leftJoin(newest, eq(newest.instrumentId, instruments.id))
    .where(eq(holdings.accountId, accountId))
    .orderBy(asc(instruments.name));
  return {
    ready,
    items: rows.map(({ date, price, currency, ...item }) => ({
      ...item,
      latest:
        date === null || price === null || currency === null
          ? null
          : { date, price: normalizeDecimal(price), currency },
    })),
  };
}

/** Only files name an instrument without an ISIN or an id that lasts, so only those are joined. */
export const namedByFile = (key: string) =>
  FILE_READERS.some((r) => key.startsWith(`${r.provider}:`));

/**
 * Sets where the price of an instrument comes from. Its stored prices are dropped when that
 * changes. Null: no such instrument.
 */
export async function chooseListing(
  db: Database,
  instrumentId: string,
  chosen: PriceListing,
): Promise<ListingChosen | null> {
  return db.transaction(async (tx) => {
    const [mine] = await tx
      .select()
      .from(instruments)
      .where(eq(instruments.id, instrumentId))
      .for('update');
    if (mine === undefined) return null;
    const [before] = await tx
      .select()
      .from(priceListings)
      .where(eq(priceListings.instrumentId, instrumentId));
    if (before?.code !== chosen.code || before.currency !== chosen.currency) {
      await tx.delete(prices).where(eq(prices.instrumentId, instrumentId));
      const { code, currency, isin } = chosen;
      const set = { code, currency, isin, checkedOn: null };
      await tx
        .insert(priceListings)
        .values({ instrumentId, ...set })
        .onConflictDoUpdate({ target: priceListings.instrumentId, set });
    }
    if (chosen.isin === null) return { same: null };
    const [other] = await tx
      .select({ id: instruments.id, name: instruments.name, key: instruments.key })
      .from(instruments)
      .leftJoin(priceListings, eq(priceListings.instrumentId, instruments.id))
      .where(
        and(
          ne(instruments.id, instrumentId),
          or(eq(instruments.isin, chosen.isin), eq(priceListings.isin, chosen.isin)),
        ),
      )
      .orderBy(asc(instruments.name))
      .limit(1);
    const joinable = other !== undefined && (namedByFile(mine.key) || namedByFile(other.key));
    return { same: joinable ? { instrumentId: other.id, name: other.name } : null };
  });
}

/**
 * Makes two instruments one: a fund that a file calls by two names. The one with an ISIN of its
 * own stays, else `intoId`. Later files that use the other name find it too. False when either
 * does not exist or neither comes from a file.
 */
export async function joinInstruments(
  db: Database,
  instrumentId: string,
  intoId: string,
): Promise<boolean> {
  if (instrumentId === intoId) return false;
  return db.transaction(async (tx) => {
    const both = await tx
      .select()
      .from(instruments)
      .where(or(eq(instruments.id, instrumentId), eq(instruments.id, intoId)))
      .orderBy(asc(instruments.key))
      .for('update');
    const mine = both.find((i) => i.id === instrumentId);
    const into = both.find((i) => i.id === intoId);
    if (mine === undefined || into === undefined) return false;
    const gone = namedByFile(mine.key) ? mine : namedByFile(into.key) ? into : null;
    if (gone === null) return false;
    const stays = gone === mine ? into : mine;
    const move = { instrumentId: stays.id };
    await tx.update(orders).set(move).where(eq(orders.instrumentId, gone.id));
    await tx.update(shareMoves).set(move).where(eq(shareMoves.instrumentId, gone.id));
    await tx.update(cashFlows).set(move).where(eq(cashFlows.instrumentId, gone.id));
    const [charge] = await tx
      .select({ charge: fundCharges.charge })
      .from(fundCharges)
      .where(eq(fundCharges.instrumentId, gone.id));
    if (charge !== undefined) {
      await tx.delete(fundCharges).where(eq(fundCharges.instrumentId, gone.id));
      await tx
        .insert(fundCharges)
        .values({ ...move, ...charge })
        .onConflictDoNothing();
    }
    // Worked out again from the orders by `revalue`.
    await tx.delete(holdings).where(eq(holdings.instrumentId, gone.id));
    await tx.delete(holdingValues).where(eq(holdingValues.instrumentId, gone.id));
    await tx.delete(prices).where(eq(prices.instrumentId, gone.id));
    await tx.update(instrumentAliases).set(move).where(eq(instrumentAliases.instrumentId, gone.id));
    await tx.insert(instrumentAliases).values({ key: gone.key, instrumentId: stays.id });
    await tx.delete(instruments).where(eq(instruments.id, gone.id));
    return true;
  });
}
