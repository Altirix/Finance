import { addDays, londonDay, type PriceListing } from '@finance/core';
import { desc, eq, inArray, max, sql } from 'drizzle-orm';
import type { Database } from '../db/client';
import { chunks } from '../db/record';
import { fxRates, holdings, instruments, orders, priceListings, prices } from '../db/schema/index';
import { fileAccountIds, revalue } from '../ledger/revalue';
import type { Log } from '../log';
import { storedCurrency } from './eodhd';
import { PriceError, type PriceProblem, type PriceSource } from './source';

/** As far back as the free plan of the price service goes. */
const HISTORY_DAYS = 365;
/** An instrument the service did not know is looked for again after this many days. */
const SEARCH_AGAIN_DAYS = 30;
/** Values are worked out again at least this far back, to fill days the server was off. */
const REVALUE_DAYS = 10;

export interface PriceDeps {
  db: Database;
  log: Log;
  now: () => Date;
  /** Null: the server has no key for a price service. */
  prices: PriceSource | null;
}

/** The London listing in pounds or pence when there is one: it has no exchange rate in it. */
export function pickListing(found: readonly PriceListing[], isin: string): PriceListing | null {
  const rank = (l: PriceListing) =>
    (l.code.endsWith('.LSE') ? 0 : 2) + (storedCurrency(l.currency) === 'GBP' ? 0 : 1);
  const same = found.filter((l) => l.isin === isin);
  return [...same].sort((a, b) => rank(a) - rank(b))[0] ?? null;
}

/** What files brought in: what is held now first, then what was sold within the history. */
async function wanted(db: Database, accountIds: readonly string[], today: string) {
  const ids = [...accountIds];
  const held = await db
    .selectDistinct({ id: holdings.instrumentId })
    .from(holdings)
    .where(inArray(holdings.accountId, ids));
  const heldIds = new Set(held.map((h) => h.id));
  const rows = await db
    .select({
      id: instruments.id,
      isin: instruments.isin,
      listing: priceListings,
      lastOrder: max(orders.executedAt),
    })
    .from(orders)
    .innerJoin(instruments, eq(instruments.id, orders.instrumentId))
    .leftJoin(priceListings, eq(priceListings.instrumentId, instruments.id))
    .where(inArray(orders.accountId, ids))
    .groupBy(instruments.id, priceListings.instrumentId)
    .orderBy(sql`${priceListings.checkedOn} asc nulls first`, desc(max(orders.executedAt)));
  const now = rows.filter((r) => heldIds.has(r.id));
  const soldRecently = rows.filter(
    (r) =>
      !heldIds.has(r.id) &&
      (r.listing?.checkedOn ?? null) === null &&
      r.lastOrder !== null &&
      londonDay(r.lastOrder) > addDays(today, -HISTORY_DAYS),
  );
  return [...now, ...soldRecently];
}

type Wanted = Awaited<ReturnType<typeof wanted>>[number];

/** Finds the listing of an instrument with an ISIN, once. Null: there is none to ask prices for. */
async function listingFor(db: Database, source: PriceSource, item: Wanted, today: string) {
  const { listing } = item;
  if (listing?.code != null && listing.currency !== null) {
    return { code: listing.code, currency: listing.currency };
  }
  const tried = listing?.checkedOn ?? null;
  if (item.isin === null || (tried !== null && tried > addDays(today, -SEARCH_AGAIN_DAYS))) {
    return null;
  }
  const found = pickListing(await source.search(item.isin), item.isin);
  const row = {
    code: found?.code ?? null,
    currency: found?.currency ?? null,
    isin: item.isin,
    checkedOn: found === null ? today : null,
  };
  await db
    .insert(priceListings)
    .values({ instrumentId: item.id, ...row })
    .onConflictDoUpdate({ target: priceListings.instrumentId, set: row });
  return found;
}

/** The day to ask from: after the last one stored, and never before the history of the service. */
export const startAfter = (last: string | null, today: string) => {
  const oldest = addDays(today, -HISTORY_DAYS);
  const next = last === null ? oldest : addDays(last, 1);
  return next > oldest ? next : oldest;
};

async function fetchRates(db: Database, source: PriceSource, currency: string, today: string) {
  const [last] = await db
    .select({ date: max(fxRates.date) })
    .from(fxRates)
    .where(eq(fxRates.currency, currency));
  const from = startAfter(last?.date ?? null, today);
  if (from > today) return;
  const rows = (await source.rates(currency, from, today)).map((r) => ({ ...r, currency }));
  for (const part of chunks(rows)) await db.insert(fxRates).values(part).onConflictDoNothing();
}

/** Stores the new prices of one instrument. Returns the first new day, or null. */
async function fetchPrices(
  db: Database,
  source: PriceSource,
  instrumentId: string,
  listing: { code: string; currency: string },
  today: string,
): Promise<string | null> {
  const [last] = await db
    .select({ date: max(prices.date) })
    .from(prices)
    .where(eq(prices.instrumentId, instrumentId));
  const from = startAfter(last?.date ?? null, today);
  const closes = from > today ? [] : await source.closes(listing, from, today);
  await db.transaction(async (tx) => {
    // The person may have picked another listing while the service answered.
    const [current] = await tx
      .select({ code: priceListings.code })
      .from(priceListings)
      .where(eq(priceListings.instrumentId, instrumentId))
      .for('update');
    if (current?.code !== listing.code) return;
    for (const part of chunks(closes.map((c) => ({ ...c, instrumentId })))) {
      await tx.insert(prices).values(part).onConflictDoNothing();
    }
    await tx
      .update(priceListings)
      .set({ checkedOn: today })
      .where(eq(priceListings.instrumentId, instrumentId));
  });
  return closes.map((c) => c.date).sort()[0] ?? null;
}

/** What the service may refuse for one holding, such as a fund outside the plan, and give for others. */
const ONE_ONLY: ReadonlySet<PriceProblem> = new Set(['key_refused', 'unexpected']);

/** Leaves the instruments alone for today. One without a listing is looked for again tomorrow. */
async function skipToday(db: Database, items: readonly Wanted[], today: string): Promise<void> {
  const tomorrow = addDays(today, 1 - SEARCH_AGAIN_DAYS);
  for (const { id, isin } of items) {
    await db
      .insert(priceListings)
      .values({ instrumentId: id, isin, checkedOn: tomorrow })
      .onConflictDoUpdate({
        target: priceListings.instrumentId,
        set: {
          checkedOn: sql`case when ${priceListings.code} is null then ${tomorrow}::date else ${today}::date end`,
        },
      });
  }
}

/**
 * Fetches the closing prices that are missing for holdings that come from files, then works out
 * the values of those accounts. Each instrument is asked for once a day, so this may run as often
 * as wanted. A failing price service is logged and leaves the rest for the next run; what it
 * refuses for one holding only does not keep the others from theirs.
 */
export async function updatePrices({ db, log, now, prices: source }: PriceDeps): Promise<void> {
  const today = londonDay(now());
  const accountIds = await fileAccountIds(db);
  if (accountIds.length === 0) return;
  let from = addDays(today, -REVALUE_DAYS);
  if (source !== null) {
    const ratesDone = new Set(['GBP']);
    const refused: Wanted[] = [];
    let answered = false;
    try {
      for (const item of await wanted(db, accountIds, today)) {
        if (item.listing?.checkedOn === today) continue;
        try {
          const listing = await listingFor(db, source, item, today);
          if (listing === null) continue;
          const currency = storedCurrency(listing.currency);
          if (!ratesDone.has(currency)) {
            ratesDone.add(currency);
            await fetchRates(db, source, currency, today);
          }
          const first = await fetchPrices(db, source, item.id, listing, today);
          answered = true;
          if (first !== null && first < from) from = first;
        } catch (error) {
          if (!(error instanceof PriceError) || !ONE_ONLY.has(error.problem)) throw error;
          log('warn', `the prices of a holding were not updated: ${error.problem}`);
          refused.push(item);
        }
      }
      // With no answer at all, it is the key or the service: everything is tried again.
      if (answered) await skipToday(db, refused, today);
    } catch (error) {
      if (!(error instanceof PriceError)) throw error;
      log('warn', `prices were not updated: ${error.problem}`);
    }
  }
  for (const id of accountIds) await revalue(db, id, today, from);
}
