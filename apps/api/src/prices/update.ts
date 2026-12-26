import {
  addDays,
  decimalToScaled,
  londonDay,
  MAX_PRICE_AGE_DAYS,
  type PriceListing,
} from '@finance/core';
import { asc, desc, eq, inArray, isNull, max, sql } from 'drizzle-orm';
import type { Database } from '../db/client';
import { chunks } from '../db/record';
import { fxRates, holdings, instruments, orders, priceListings, prices } from '../db/schema/index';
import { fillPast, PAST_DAYS, pastHoldings, trackedIds, type PastHolding } from '../ledger/past';
import { fileAccountIds, revalue } from '../ledger/revalue';
import { ratesOn, seriesBy, worth } from '../ledger/series';
import type { Log } from '../log';
import { storedCurrency } from './eodhd';
import { PriceError, type Close, type PriceProblem, type PriceSource } from './source';

/** As far back as the free plan of the price service goes. */
const HISTORY_DAYS = PAST_DAYS;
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

interface Wanted {
  id: string;
  isin: string | null;
  listing: typeof priceListings.$inferSelect | null;
}

const triedLately = (listing: Wanted['listing'], today: string) =>
  listing?.checkedOn != null && listing.checkedOn > addDays(today, -SEARCH_AGAIN_DAYS);

/** Finds the listing of an instrument with an ISIN, once. Null: there is none to ask prices for. */
async function listingFor(db: Database, source: PriceSource, item: Wanted, today: string) {
  const { listing } = item;
  if (listing?.code != null && listing.currency !== null) {
    return { code: listing.code, currency: listing.currency };
  }
  if (item.isin === null || triedLately(listing, today)) return null;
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

/** Runs `fetchOne` for each item. A failing service leaves the rest for the next run. */
async function fetchEach<T extends Wanted>(
  { db, log }: PriceDeps,
  items: readonly T[],
  today: string,
  fetchOne: (item: T) => Promise<boolean>,
): Promise<void> {
  const refused: Wanted[] = [];
  let answered = false;
  try {
    for (const item of items) {
      try {
        if (await fetchOne(item)) answered = true;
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

/** Fetches the rates of each currency once. */
function rateFetcher(db: Database, source: PriceSource, today: string) {
  const done = new Set(['GBP']);
  return async (quoted: string) => {
    const currency = storedCurrency(quoted);
    if (done.has(currency)) return;
    done.add(currency);
    await fetchRates(db, source, currency, today);
  };
}

/**
 * Fetches the closing prices that are missing for holdings that come from files, then works out
 * the values of those accounts. Each instrument is asked for once a day, so this may run as often
 * as wanted. A failing price service is logged and leaves the rest for the next run; what it
 * refuses for one holding only does not keep the others from theirs.
 */
export async function updatePrices(deps: PriceDeps): Promise<void> {
  const { db, prices: source } = deps;
  const today = londonDay(deps.now());
  const accountIds = await fileAccountIds(db);
  if (accountIds.length === 0) return;
  let from = addDays(today, -REVALUE_DAYS);
  if (source !== null) {
    const ratesFor = rateFetcher(db, source, today);
    const due = (await wanted(db, accountIds, today)).filter((i) => i.listing?.checkedOn !== today);
    await fetchEach(deps, due, today, async (item) => {
      const listing = await listingFor(db, source, item, today);
      if (listing === null) return false;
      await ratesFor(listing.currency);
      const first = await fetchPrices(db, source, item.id, listing, today);
      if (first !== null && first < from) from = first;
      return true;
    });
  }
  for (const id of accountIds) await revalue(db, id, today, from);
}

const lettersOf = (text: string) => text.toUpperCase().replace(/[^A-Z0-9]/g, '');
const firstWord = (name: string) => lettersOf(name.trim().split(/\s+/)[0] ?? '');

/**
 * The most likely listing of a symbol: of a company with the same first word, then in London, then
 * in the US. Only a guess: other companies can have the symbol, so its price is checked as well.
 */
export function guessListing(
  found: readonly PriceListing[],
  symbol: string,
  name: string,
): PriceListing | null {
  const rank = (l: PriceListing) =>
    (firstWord(l.name) === firstWord(name) ? 0 : 4) +
    (l.code.endsWith('.LSE') ? 0 : l.code.endsWith('.US') ? 1 : 2);
  const same = found.filter(
    (l) => lettersOf(l.code.slice(0, l.code.lastIndexOf('.'))) === lettersOf(symbol),
  );
  return [...same].sort((a, b) => rank(a) - rank(b))[0] ?? null;
}

/** Whether these prices give about the value that the provider gave for the holding. */
async function agrees(db: Database, closes: readonly Close[], known: PastHolding['known']) {
  if (known === null) return false;
  const close = closes
    .filter((c) => c.date <= known.date && c.date >= addDays(known.date, -MAX_PRICE_AGE_DAYS))
    .sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  if (close === undefined) return false;
  const rates = seriesBy(
    await db.select().from(fxRates).orderBy(asc(fxRates.date)),
    (r) => r.currency,
  );
  const value = worth(
    decimalToScaled(known.quantity),
    close,
    known.currency,
    ratesOn(rates, known.date),
  );
  // A day's move and a few days between the two still fit. Pence for pounds does not.
  return value !== null && value * 5 >= known.value * 4 && value * 4 <= known.value * 5;
}

/** Finds a holding by its symbol, and stores the listing with its prices when they fit. */
async function findBySymbol(
  db: Database,
  source: PriceSource,
  item: PastWanted & { symbol: string },
  ratesFor: (currency: string) => Promise<void>,
  today: string,
): Promise<void> {
  const guess = guessListing(await source.search(item.symbol), item.symbol, item.name);
  let closes: Close[] = [];
  if (guess !== null) {
    await ratesFor(guess.currency);
    closes = await source.closes(guess, startAfter(null, today), today);
  }
  const listing = guess !== null && (await agrees(db, closes, item.known)) ? guess : null;
  await db.transaction(async (tx) => {
    const { code = null, currency = null, isin = null } = listing ?? {};
    const set = { code, currency, isin, checkedOn: today };
    const [row] = await tx
      .insert(priceListings)
      .values({ instrumentId: item.id, ...set })
      // The person may have picked a listing while the service answered.
      .onConflictDoUpdate({
        target: priceListings.instrumentId,
        set,
        setWhere: isNull(priceListings.code),
      })
      .returning();
    if (row === undefined || listing === null) return;
    for (const part of chunks(closes.map((c) => ({ ...c, instrumentId: item.id })))) {
      await tx.insert(prices).values(part).onConflictDoNothing();
    }
  });
}

type PastWanted = Awaited<ReturnType<typeof wantedForPast>>[number];

/** What connected accounts held before their first read, without a price from that time. */
async function wantedForPast(db: Database, accountIds: readonly string[], today: string) {
  const wanted = new Map<string, PastHolding & { until: string }>();
  for (const id of accountIds) {
    for (const held of await pastHoldings(db, id, addDays(today, -HISTORY_DAYS))) {
      const other = wanted.get(held.instrumentId);
      if (other === undefined || other.until < held.until) wanted.set(held.instrumentId, held);
    }
  }
  const rows = await db
    .select({
      id: instruments.id,
      isin: instruments.isin,
      symbol: instruments.symbol,
      name: instruments.name,
      kind: instruments.kind,
      listing: priceListings,
      priced: sql<boolean>`exists (select 1 from ${prices} where ${prices.instrumentId} = ${instruments.id})`,
    })
    .from(instruments)
    .leftJoin(priceListings, eq(priceListings.instrumentId, instruments.id))
    .where(inArray(instruments.id, [...wanted.keys()]))
    .orderBy(asc(instruments.name));
  const items = rows.map((r) => ({
    ...r,
    ...(wanted.get(r.id) as PastHolding & { until: string }),
  }));
  return items.filter(({ listing, until, priced }) =>
    listing?.code != null && (listing.checkedOn === null || listing.checkedOn < until)
      ? true
      : !priced && !triedLately(listing, today),
  );
}

/**
 * Fills in what connected accounts were worth before their first read. Each holding needs its
 * prices only once, because the provider values it from then on. One without an ISIN is looked for
 * by its symbol. A coin has neither, so an account with coins gets no past values.
 */
export async function updatePast(deps: PriceDeps): Promise<void> {
  const { db, prices: source } = deps;
  const today = londonDay(deps.now());
  const accountIds = await trackedIds(db);
  if (accountIds.length === 0) return;
  if (source !== null) {
    const ratesFor = rateFetcher(db, source, today);
    const due = await wantedForPast(db, accountIds, today);
    await fetchEach(deps, due, today, async (item) => {
      const { symbol } = item;
      if (item.listing?.code == null && item.isin === null) {
        if (symbol === null || item.kind === 'crypto') return false;
        await findBySymbol(db, source, { ...item, symbol }, ratesFor, today);
        return true;
      }
      const listing = await listingFor(db, source, item, today);
      if (listing === null) return false;
      await ratesFor(listing.currency);
      await fetchPrices(db, source, item.id, listing, today);
      return true;
    });
  }
  for (const id of accountIds) await fillPast(db, id);
}
