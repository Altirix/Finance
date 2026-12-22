import {
  BENCHMARKS,
  DEFAULT_BENCHMARK,
  londonDay,
  type BenchmarkAnswer,
  type BenchmarkId,
} from '@finance/core';
import { and, asc, eq, max } from 'drizzle-orm';
import type { Database } from '../db/client';
import { readComparison } from '../db/growth';
import { chunks } from '../db/record';
import { benchmarkChoice, benchmarkPrices } from '../db/schema/index';
import { PriceError } from './source';
import { startAfter, type PriceDeps } from './update';

async function readChoice(db: Database) {
  const [row] = await db.select().from(benchmarkChoice);
  return row ?? { benchmark: DEFAULT_BENCHMARK, checkedOn: null };
}

/** Keeps the choice. The prices of the one before stay, in case it is picked again. */
export async function chooseBenchmark(db: Database, benchmark: BenchmarkId): Promise<void> {
  const set = { benchmark, checkedOn: null };
  await db
    .insert(benchmarkChoice)
    .values(set)
    .onConflictDoUpdate({ target: benchmarkChoice.id, set });
}

/**
 * Fetches the closing prices that are missing for the chosen index, with one request a day. The
 * next run tries again only when the service was out of reach or out of requests: any other refusal
 * would be the same all day and use up the requests that the holdings need.
 */
export async function updateBenchmark({ db, log, now, prices: source }: PriceDeps): Promise<void> {
  if (source === null) return;
  const today = londonDay(now());
  const { benchmark, checkedOn } = await readChoice(db);
  if (checkedOn === today) return;
  const [last] = await db
    .select({ date: max(benchmarkPrices.date) })
    .from(benchmarkPrices)
    .where(eq(benchmarkPrices.benchmark, benchmark));
  const from = startAfter(last?.date ?? null, today);
  try {
    const listing = { code: `${BENCHMARKS[benchmark].ticker}.LSE`, currency: 'GBP' };
    const closes = from > today ? [] : await source.closes(listing, from, today);
    const rows = closes.map(({ date, price }) => ({ benchmark, date, price }));
    for (const part of chunks(rows)) {
      await db.insert(benchmarkPrices).values(part).onConflictDoNothing();
    }
  } catch (error) {
    if (!(error instanceof PriceError)) throw error;
    log('warn', `the prices of the index were not updated: ${error.problem}`);
    if (error.problem === 'unreachable' || error.problem === 'limit_reached') return;
  }
  await db.insert(benchmarkChoice).values({ benchmark }).onConflictDoNothing();
  // The person may have picked another index while the service answered.
  await db
    .update(benchmarkChoice)
    .set({ checkedOn: today })
    .where(and(eq(benchmarkChoice.id, 1), eq(benchmarkChoice.benchmark, benchmark)));
}

export async function readBenchmark(
  db: Database,
  from: string | null,
  ready: boolean,
): Promise<BenchmarkAnswer> {
  const { benchmark } = await readChoice(db);
  const prices = await db
    .select({ date: benchmarkPrices.date, price: benchmarkPrices.price })
    .from(benchmarkPrices)
    .where(eq(benchmarkPrices.benchmark, benchmark))
    .orderBy(asc(benchmarkPrices.date));
  return {
    benchmark,
    ready,
    pricesFrom: prices[0]?.date ?? null,
    ...(await readComparison(db, prices, from)),
  };
}
