import { AccountGrowth, addDays, TotalGrowth, type PriceListing } from '@finance/core';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createAccount } from '../src/db/accounts';
import type { Database } from '../src/db/client';
import { recordAccountData } from '../src/db/record';
import { dailyValues, holdingValues, priceListings } from '../src/db/schema/index';
import { goBack } from '../src/ledger/positions';
import { silentLog } from '../src/log';
import { PriceError, type PriceSource } from '../src/prices/source';
import { guessListing, updatePast } from '../src/prices/update';
import type { AccountData, ProviderInstrument } from '../src/providers/types';
import { openSignedIn, openTestDb, SAMPLE_ACCOUNT } from './support';

const ACCOUNT = { ...SAMPLE_ACCOUNT, value: undefined };
const NOW = new Date('2026-12-21T12:00:00Z');
const READ = '2026-12-21';

const instrument = (symbol: string, name: string): ProviderInstrument => ({
  kind: 'share',
  name,
  symbol,
  isin: null,
  localId: symbol,
});
const MADE = instrument('MADE', 'Madeup Devices, Inc.');
const FUND = instrument('EXFD', 'Example Core ETF');

const listing = (code: string, name: string, currency: string): PriceListing => ({
  code,
  name,
  currency,
  isin: null,
});
const FOUND = [
  listing('MADE.LSE', 'Another Company PLC', 'GBX'),
  listing('MADE.US', 'Madeup Devices Inc', 'USD'),
  listing('MADEX.US', 'Madeup Devices Fund', 'USD'),
  listing('EXFD.XETRA', 'Example Core ETF', 'EUR'),
  listing('EXFD.LSE', 'Example Core ETF USD Acc', 'GBX'),
];

/** Every day from 1 December has the price of the code, 1.25 dollars to the pound. */
function fakePrices(priceOn: Record<string, (day: string) => string>) {
  const calls: string[] = [];
  const state = { fail: null as PriceError | null };
  const each = (from: string, to: string) => {
    const days: string[] = [];
    const first = from > '2026-12-01' ? from : '2026-12-01';
    for (let day = first; day <= to; day = addDays(day, 1)) days.push(day);
    return days;
  };
  const called = (call: string) => {
    calls.push(call);
    if (state.fail !== null) throw state.fail;
  };
  const source: PriceSource = {
    search: async (query) => {
      called(`search ${query}`);
      return FOUND.filter((l) => l.code.startsWith(query));
    },
    closes: async ({ code, currency }, from, to) => {
      called(`closes ${code}`);
      const price = priceOn[code];
      if (price === undefined) return [];
      return each(from, to).map((date) => ({
        date,
        price: price(date),
        currency: currency === 'GBX' ? 'GBP' : currency,
      }));
    },
    rates: async (currency, from, to) => {
      called(`rates ${currency}`);
      return each(from, to).map((date) => ({ date, perPound: '1.25' }));
    },
  };
  return { source, calls, state };
}

const buy = (
  ref: string,
  of: ProviderInstrument,
  day: string,
  quantity: string,
  total: number,
) => ({
  ref,
  instrument: of,
  side: 'buy' as const,
  executedAt: new Date(`${day}T10:00:00Z`),
  quantity,
  unitPrice: '1',
  priceCurrency: 'GBP',
  total,
  fees: null,
});
const paid = (ref: string, date: string, amount: number) => ({
  ref,
  kind: 'contribution' as const,
  date,
  amount,
  instrument: null,
  note: null,
});

/** 10 MADE at 100 dollars and 20 EXFD at 5 pounds are 900 pounds, with 50 in cash. */
const HELD: AccountData = {
  currency: 'GBP',
  values: [{ date: READ, total: 95_000, cash: 5_000 }],
  holdings: {
    date: READ,
    items: [
      { instrument: MADE, quantity: '10', cost: null, value: 80_000 },
      { instrument: FUND, quantity: '20', cost: null, value: 10_000 },
    ],
  },
};
const HISTORY: AccountData = {
  currency: 'GBP',
  orders: [buy('1', MADE, '2026-12-03', '10', 70_000), buy('2', FUND, '2026-12-10', '20', 10_000)],
  cashFlows: [paid('a', '2026-12-02', 72_000), paid('b', '2026-12-09', 13_000)],
};
const PRICES = {
  'MADE.US': (day: string) => (day < '2026-12-05' ? '90' : '100'),
  'EXFD.LSE': () => '5',
};

let db: Database;
let accountId: string;
let browser: Awaited<ReturnType<typeof openSignedIn>>;
const record = (data: AccountData) =>
  recordAccountData(db, { accountId, provider: 'snaptrade', source: 'connection' }, data);
const update = (prices: PriceSource | null, now = NOW) =>
  updatePast({ db, log: silentLog, prices, now: () => now });
const values = async () =>
  Object.fromEntries(
    (await db.select().from(dailyValues).orderBy(dailyValues.date)).map((v) => [
      v.date,
      [v.valueMinor, v.cashMinor],
    ]),
  );
const growth = async (query = '') => {
  const answer = await browser.send('GET', `/accounts/${accountId}/growth${query}`);
  const total = TotalGrowth.parse((await browser.send('GET', `/growth${query}`)).json);
  return { ...AccountGrowth.parse(answer.json), total };
};

beforeEach(async () => {
  db = await openTestDb();
  accountId = await createAccount(db, ACCOUNT);
  browser = await openSignedIn(db, { now: () => NOW });
});

describe('values before the first read', () => {
  it('are worked out from orders, payments and prices', async () => {
    await record(HELD);
    await record(HISTORY);
    const { source, calls } = fakePrices(PRICES);
    await update(source);
    expect(calls.sort()).toEqual([
      'closes EXFD.LSE',
      'closes MADE.US',
      'rates USD',
      'search EXFD',
      'search MADE',
    ]);
    const days = await values();
    expect(days['2026-12-01']).toBeUndefined();
    // Paid in and not invested yet, then 10 x 90 dollars, 10 x 100 dollars, and both holdings.
    expect(days['2026-12-02']).toEqual([72_000, 72_000]);
    expect(days['2026-12-03']).toEqual([74_000, 2_000]);
    expect(days['2026-12-05']).toEqual([82_000, 2_000]);
    expect(days['2026-12-09']).toEqual([95_000, 15_000]);
    expect(days['2026-12-20']).toEqual([95_000, 5_000]);
    expect(days[READ]).toEqual([95_000, 5_000]);

    const { growth: grown, past, total } = await growth();
    expect(grown?.summary).toMatchObject({ from: '2026-12-02', paidIn: 13_000, gain: 10_000 });
    expect(past).toEqual({
      accountId,
      from: '2026-12-02',
      until: READ,
      unpriced: [],
      estimated: [],
      withoutCash: false,
    });
    expect(total.past).toEqual([past]);
    expect(total.worth[0]).toMatchObject({ date: '2026-12-02', owned: 72_000 });
    expect((await growth(`?from=${READ}`)).past).toBeNull();
  });

  it('asks for prices once, and changes nothing when nothing is new', async () => {
    await record(HELD);
    await record(HISTORY);
    const { source, calls } = fakePrices(PRICES);
    await update(source);
    const before = await values();
    calls.length = 0;
    await update(source);
    await update(source, new Date('2026-12-22T12:00:00Z'));
    expect(calls).toEqual([]);
    expect(await values()).toEqual(before);
  });

  it('take in an older order that comes later, and keep a value typed in', async () => {
    await record(HELD);
    await record({ ...HISTORY, orders: HISTORY.orders?.slice(1) });
    const { source } = fakePrices(PRICES);
    await update(source);
    // Without its order, MADE counts as held from the first day.
    expect((await growth()).past).toMatchObject({ estimated: [MADE.name], withoutCash: false });
    await browser.send('PUT', `/accounts/${accountId}/values/2026-12-04`, { amount: 1 });
    await record(HISTORY);
    await update(source);
    expect((await growth()).past).toMatchObject({ estimated: [] });
    const days = await values();
    expect(days['2026-12-03']).toEqual([74_000, 2_000]);
    expect(days['2026-12-04']).toEqual([1, null]);
  });

  it('leave the cash out when it does not add up or no payment is known', async () => {
    await record(HELD);
    await record({ ...HISTORY, cashFlows: [paid('b', '2026-12-04', 90_000)] });
    const { source } = fakePrices(PRICES);
    await update(source);
    expect((await values())['2026-12-06']).toEqual([80_000, null]);
    const { growth: grown, past } = await growth();
    expect(past?.withoutCash).toBe(true);
    // 720 on the day of the purchase, then 800: the cash and the second purchase are no growth.
    expect(grown?.summary.gain).toBe(8_000);
  });

  it('do not trust a price that is far from what the provider says', async () => {
    await record(HELD);
    await record(HISTORY);
    const { source, calls } = fakePrices({ ...PRICES, 'MADE.US': () => '9' });
    await update(source);
    const rows = await db.select().from(priceListings).orderBy(priceListings.code);
    expect(rows.map((r) => r.code)).toEqual(['EXFD.LSE', null]);
    // Only the days without it have a value.
    expect(Object.keys(await values())).toEqual(['2026-12-02', READ]);
    expect((await growth()).past?.unpriced).toEqual([MADE.name]);
    calls.length = 0;
    await update(source, new Date('2026-12-22T12:00:00Z'));
    expect(calls).toEqual([]);
  });

  it('stop at a share split that is not on record', async () => {
    await record(HELD);
    await record(HISTORY);
    const { source } = fakePrices({
      ...PRICES,
      'MADE.US': (day) => (day < '2026-12-08' ? '1000' : '100'),
    });
    await update(source);
    expect((await growth()).past?.from).toBe('2026-12-08');
  });

  it('go back through a split on record', async () => {
    await record(HELD);
    await record({
      ...HISTORY,
      orders: [
        buy('1', MADE, '2026-12-03', '1', 70_000),
        buy('2', FUND, '2026-12-10', '20', 10_000),
      ],
      shareMoves: [
        { ref: 's', instrument: MADE, kind: 'split', date: '2026-12-08', quantity: '9' },
      ],
    });
    const { source } = fakePrices({
      ...PRICES,
      'MADE.US': (day) => (day < '2026-12-08' ? '1000' : '100'),
    });
    await update(source);
    const days = await values();
    expect(days['2026-12-07']).toEqual([82_000, 2_000]);
    expect(days['2026-12-08']).toEqual([82_000, 2_000]);
    expect((await growth()).past).toMatchObject({ from: '2026-12-02', estimated: [] });
  });

  it('wait for the price service, and need none for an account without a history', async () => {
    await record(HELD);
    const { source, calls, state } = fakePrices(PRICES);
    await update(source);
    expect(calls).toEqual([]);
    expect((await growth()).past).toBeNull();

    await record(HISTORY);
    state.fail = new PriceError('limit_reached');
    await update(source);
    expect((await growth()).past).toMatchObject({ from: null, unpriced: [FUND.name, MADE.name] });
    await update(null);
    state.fail = null;
    await update(source);
    expect((await growth()).past).toMatchObject({ from: '2026-12-02', unpriced: [] });
    const held = await db.select().from(holdingValues).where(eq(holdingValues.date, '2026-12-05'));
    expect(held).toMatchObject([{ valueMinor: 80_000 }]);
  });
});

describe('guessing a listing', () => {
  it('prefers the same name, then London, and needs the same symbol', () => {
    expect(guessListing(FOUND, 'MADE', MADE.name)?.code).toBe('MADE.US');
    expect(guessListing(FOUND, 'EXFD', FUND.name)?.code).toBe('EXFD.LSE');
    expect(guessListing(FOUND, 'NONE', 'Madeup')).toBeNull();
  });
});

describe('going back from what is held', () => {
  const ONE = 10n ** 18n;
  const now = { date: '2026-12-05', held: new Map([['a', 5n * ONE]]), cash: null };
  const move = (date: string, change: bigint) => ({ date, instrumentId: 'a', change });

  it('adds what was sold and takes off what was bought', () => {
    const days = goBack(
      now,
      [move('2026-12-05', -2n * ONE), move('2026-12-04', 7n * ONE), move('2026-12-09', ONE)],
      [],
      '2026-12-02',
    );
    expect(days.map((d) => [d.date, d.held.get('a')])).toEqual([
      ['2026-12-02', undefined],
      ['2026-12-03', undefined],
      ['2026-12-04', 7n * ONE],
    ]);
  });

  it('ends where more was bought than there is, but not for a rounding', () => {
    const back = (bought: bigint) =>
      goBack(now, [move('2026-12-04', bought)], [], '2026-12-01').length;
    expect(back(6n * ONE)).toBe(1);
    expect(back(5n * ONE + ONE / 1000n)).toBe(4);
  });
});
