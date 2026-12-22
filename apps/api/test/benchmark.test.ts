import { BenchmarkAnswer } from '@finance/core';
import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { createAccount, setManualValue } from '../src/db/accounts';
import type { Database } from '../src/db/client';
import { addPayments } from '../src/db/payments';
import { sessions } from '../src/db/schema/index';
import { silentLog } from '../src/log';
import { PriceError, type PriceProblem, type PriceSource } from '../src/prices/source';
import { priceJob } from '../src/prices/timer';
import { openBrowser, openTestDb, SAMPLE_ACCOUNT } from './support';

const NOW = new Date('2026-12-21T12:00:00Z');

/** A price service with one index at 100, and 110 from 10 December on. */
function fakePrices() {
  const asked: string[] = [];
  const state = { problem: null as PriceProblem | null };
  const source: PriceSource = {
    search: () => Promise.resolve([]),
    rates: () => Promise.resolve([]),
    closes: ({ code }, from, to) => {
      asked.push(`${code} ${from} ${to}`);
      if (state.problem !== null) return Promise.reject(new PriceError(state.problem));
      const days = Array.from(
        { length: 21 },
        (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}`,
      );
      return Promise.resolve(
        days
          .filter((date) => date >= from && date <= to)
          .map((date) => ({ date, price: date < '2026-12-10' ? '100' : '110', currency: 'GBP' })),
      );
    },
  };
  return { source, asked, state };
}

let db: Database;
beforeEach(async () => {
  db = await openTestDb();
  await db.insert(sessions).values({
    tokenHash: createHash('sha256').update('test-token').digest('hex'),
    createdAt: new Date('2026-12-21T00:00:00Z'),
    expiresAt: new Date('2027-01-20T00:00:00Z'),
  });
});

function open(prices?: PriceSource) {
  const browser = openBrowser(db, prices === undefined ? {} : { prices });
  browser.setCookie('__Host-finance=test-token');
  const read = async (query = '') =>
    BenchmarkAnswer.parse((await browser.send('GET', `/benchmark${query}`)).json);
  return { ...browser, read };
}
const job = (prices: PriceSource | null, now = () => NOW) =>
  priceJob({ db, log: silentLog, prices, now });

describe('benchmark', () => {
  it('starts with an index of the whole world, and says when prices are missing', async () => {
    await job(null)();
    expect(await open().read()).toEqual({
      benchmark: 'all_world',
      ready: false,
      pricesFrom: null,
      total: null,
      accounts: [],
    });
  });

  it('compares the accounts with the same payments in the index', async () => {
    const { source } = fakePrices();
    const id = await createAccount(db, SAMPLE_ACCOUNT);
    await createAccount(db, { ...SAMPLE_ACCOUNT, name: 'Bank', type: 'current' });
    await addPayments(db, id, {
      date: '2026-12-15',
      payments: [{ kind: 'contribution', amount: 50_000 }],
    });
    await setManualValue(db, id, '2026-12-20', 158_000);
    await job(source)();
    const answer = await open(source).read();
    expect(answer).toMatchObject({ ready: true, pricesFrom: '2026-12-01' });
    // 1,000.00 grew by a tenth, and 500.00 came in after that.
    expect(answer.total?.summary).toMatchObject({ value: 158_000, indexValue: 160_000 });
    expect(answer.accounts).toEqual([{ id, name: 'Sample ISA', summary: answer.total?.summary }]);
    const later = await open(source).read('?from=2026-12-10');
    expect(later.total?.summary.from).toBe('2026-12-10');
  });

  it('asks for the prices of the chosen index once a day, from where they end', async () => {
    const { source, asked } = fakePrices();
    let now = NOW;
    const run = job(source, () => now);
    await run();
    now = new Date('2026-12-21T14:00:00Z');
    await run();
    expect(asked).toEqual(['VWRP.LSE 2025-12-21 2026-12-21']);
    now = new Date('2026-12-22T12:00:00Z');
    await run();
    expect(asked.slice(1)).toEqual(['VWRP.LSE 2026-12-22 2026-12-22']);
  });

  it('gets the prices of another index as soon as it is picked', async () => {
    const { source, asked } = fakePrices();
    const { send, read } = open(source);
    expect((await send('PUT', '/benchmark', { benchmark: 'sp500' })).status).toBe(204);
    expect(asked).toEqual(['VUAG.LSE 2025-12-21 2026-12-21']);
    expect(await read()).toMatchObject({ benchmark: 'sp500', pricesFrom: '2026-12-01' });
    expect((await send('PUT', '/benchmark', { benchmark: 'gold' })).status).toBe(400);
  });

  it('keeps the choice when the price service fails, and tries again', async () => {
    const { source, asked, state } = fakePrices();
    state.problem = 'limit_reached';
    const { send, read } = open(source);
    expect((await send('PUT', '/benchmark', { benchmark: 'ftse100' })).status).toBe(204);
    expect(await read()).toMatchObject({ benchmark: 'ftse100', pricesFrom: null });
    state.problem = null;
    await job(source)();
    expect(asked).toHaveLength(2);
    expect((await read()).pricesFrom).toBe('2026-12-01');
  });

  it('asks only once a day for an index that the service refuses', async () => {
    const { source, asked, state } = fakePrices();
    state.problem = 'key_refused';
    await job(source)();
    await job(source)();
    expect(asked).toHaveLength(1);
  });
});
