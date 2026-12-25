import {
  AccountDetail,
  AccountPrices,
  ImportReport,
  type InstitutionId,
  type PriceListing,
} from '@finance/core';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createAccount } from '../src/db/accounts';
import { recordAccountData } from '../src/db/record';
import type { Database } from '../src/db/client';
import {
  accounts,
  cashFlows,
  connections,
  dailyValues,
  fundCharges,
  holdingValues,
  instruments,
  orders,
  priceListings,
  prices,
} from '../src/db/schema/index';
import { silentLog } from '../src/log';
import { PriceError, type PriceSource } from '../src/prices/source';
import { priceJob } from '../src/prices/timer';
import { updatePrices } from '../src/prices/update';
import { fixture, openBrowser, openSignedIn, openTestDb, SAMPLE_ACCOUNT } from './support';

const NOW = new Date('2026-12-21T12:00:00Z');

const WORLD: PriceListing = {
  code: 'EXWD.LSE',
  name: 'Example World',
  currency: 'GBX',
  isin: 'IE00EXAMPL12',
};
const GILT: PriceListing = {
  code: 'EXGL.LSE',
  name: 'Example Gilt',
  currency: 'USD',
  isin: 'IE00EXAMPL20',
};

/** A price service with one price for each code, on every day asked for from 1 December. */
function fakePrices(daily: Record<string, string>) {
  const calls: string[] = [];
  const state = { fail: null as PriceError | null, refusedCode: '' };
  const days = (from: string, to: string) =>
    Array.from({ length: 21 }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}`).filter(
      (d) => d >= from && d <= to,
    );
  const called = (call: string) => {
    calls.push(call);
    if (state.fail !== null) throw state.fail;
  };
  const source: PriceSource = {
    search: async (query) => {
      called(`search ${query}`);
      return [{ ...WORLD, code: 'EXWD.XETRA', currency: 'EUR' }, WORLD, GILT].filter(
        (l) => l.isin === query,
      );
    },
    closes: async ({ code, currency }, from, to) => {
      called(`closes ${code}`);
      if (code === state.refusedCode) throw new PriceError('key_refused');
      const price = daily[code];
      if (price === undefined) return [];
      return days(from, to).map((date) => ({
        date,
        price,
        currency: currency === 'GBX' ? 'GBP' : currency,
      }));
    },
    rates: async (currency, from, to) => {
      called(`rates ${currency}`);
      return days(from, to).map((date) => ({ date, perPound: '1.25' }));
    },
  };
  return { source, calls, state };
}

let db: Database;
beforeEach(async () => {
  db = await openTestDb();
});

async function setUp(institution: InstitutionId, prices?: PriceSource) {
  const accountId = await createAccount(db, { ...SAMPLE_ACCOUNT, institution });
  const browser = await openSignedIn(db, { now: () => NOW, prices });
  const send = async (files: Record<string, string>, query = '') =>
    browser.upload(`/accounts/${accountId}/import${query}`, files);
  return {
    accountId,
    browser,
    send,
    importIt: async (files: Record<string, string>, query = '') => {
      const answer = await send(files, query);
      expect(answer.status).toBe(200);
      return ImportReport.parse(answer.json);
    },
    detail: async () =>
      AccountDetail.parse((await browser.send('GET', `/accounts/${accountId}`)).json),
  };
}

const TRADES = { 'trades.csv': fixture('investengine-trades.csv') };
const AJ = {
  'transactions.csv': fixture('ajbell-transactions.csv'),
  'cash.csv': fixture('ajbell-cash.csv'),
};

const stored = async () => ({
  orders: await db.select().from(orders).orderBy(orders.ref),
  flows: await db.select().from(cashFlows).orderBy(cashFlows.ref),
  instruments: await db.select().from(instruments).orderBy(instruments.key),
  values: await db.select().from(dailyValues).orderBy(dailyValues.date),
  held: await db
    .select()
    .from(holdingValues)
    .orderBy(holdingValues.date, holdingValues.instrumentId),
});

describe('importing files', () => {
  it('needs a sign-in', async () => {
    const answer = await openBrowser(db).upload('/accounts/x/import', TRADES);
    expect(answer.status).toBe(401);
  });

  it('shows what an import would do and stores nothing', async () => {
    const { importIt } = await setUp('investengine');
    const before = await stored();
    const report = await importIt(TRADES, '?preview=1');
    expect(report).toMatchObject({
      files: [{ kind: 'InvestEngine trading statement', from: '2026-12-01', to: '2026-12-15' }],
      orders: { added: 5, known: 0 },
      holdings: [
        { name: 'Example Gilt ETF', quantity: '20' },
        { name: 'Example World ETF', quantity: '10' },
      ],
      incomplete: [],
    });
    expect(await stored()).toEqual(before);
  });

  it.each([
    ['investengine', TRADES],
    ['ajbell', AJ],
  ] as const)('adds nothing when %s files come twice', async (institution, files) => {
    const { importIt } = await setUp(institution);
    const first = await importIt(files);
    const before = await stored();
    const again = await importIt(files);
    expect(again.orders).toEqual({ added: 0, known: first.orders.added });
    expect(again.cashFlows).toEqual({ added: 0, known: first.cashFlows.added, typed: 0 });
    expect(await stored()).toEqual(before);
  });

  it('counts a row once when two files overlap', async () => {
    const { importIt } = await setUp('investengine');
    const [header, ...rows] = fixture('investengine-trades.csv').trim().split('\n');
    const report = await importIt({
      'a.csv': [header, ...rows.slice(0, 4)].join('\n'),
      'b.csv': [header, ...rows.slice(3)].join('\n'),
    });
    expect(report.orders).toEqual({ added: 5, known: 0 });
    expect(await db.select().from(orders)).toHaveLength(5);
  });

  it('leaves out a payment that was typed in by hand, once for each', async () => {
    const { accountId, importIt } = await setUp('ajbell');
    await db.insert(cashFlows).values({
      accountId,
      ref: 'typed-1',
      kind: 'contribution',
      date: '2026-12-01',
      amountMinor: 50_000,
      source: 'manual',
    });
    const report = await importIt(AJ);
    // Four from the cash statement and the holding that was moved in.
    expect(report.cashFlows).toEqual({ added: 5, known: 0, typed: 1 });
    expect((await importIt(AJ)).cashFlows).toEqual({ added: 0, known: 5, typed: 1 });
    const paid = await db.select().from(cashFlows).where(eq(cashFlows.kind, 'contribution'));
    expect(paid).toHaveLength(2);
  });

  it('names what was sold without being bought, and gives no value for it', async () => {
    const { source } = fakePrices({ 'EXWD.LSE': '101', 'EXGL.LSE': '6' });
    const { importIt, detail } = await setUp('investengine', source);
    const [header, ...rows] = fixture('investengine-trades.csv').trim().split('\n');
    const late = await importIt({ 'late.csv': [header, ...rows.slice(3)].join('\n') });
    expect(late.incomplete).toEqual(['Example World ETF']);
    expect(late.holdings.map((h) => h.name)).toEqual(['Example Gilt ETF']);
    expect((await detail()).account.latest?.source).toBe('manual');
    const full = await importIt({ 'early.csv': [header, ...rows.slice(0, 3)].join('\n') });
    expect(full.incomplete).toEqual([]);
    expect((await detail()).account.latest?.source).toBe('prices');
  });

  it('refuses a wrong file with its reason, and stores nothing of the good one', async () => {
    const { send } = await setUp('investengine');
    const bad = fixture('investengine-trades.csv').replace('15/12/26', '15/13/26');
    const answer = await send({ ...TRADES, 'bad.csv': bad });
    expect(answer.status).toBe(422);
    expect(answer.json).toMatchObject({
      error: { code: 'file_problem', message: expect.stringContaining('bad.csv (line 6)') },
    });
    expect(await db.select().from(orders)).toEqual([]);
    expect((await send({})).status).toBe(400);
  });

  it('refuses an account that a connection updates', async () => {
    const { accountId, send } = await setUp('ajbell');
    const [connection] = await db
      .insert(connections)
      .values({ connector: 'sample', label: 'Sample' })
      .returning();
    await db
      .update(accounts)
      .set({ connectionId: connection?.id })
      .where(eq(accounts.id, accountId));
    expect(await send(AJ)).toMatchObject({
      status: 409,
      json: { error: { code: 'account_connected' } },
    });
  });

  it('refuses an account that a connection filled before', async () => {
    const { accountId, send } = await setUp('ajbell');
    const flow = {
      ref: 'transaction:1',
      kind: 'contribution' as const,
      date: '2026-12-01',
      amount: 100,
      instrument: null,
      note: null,
    };
    await recordAccountData(
      db,
      { accountId, provider: 'snaptrade', source: 'connection' },
      { currency: 'GBP', cashFlows: [flow] },
    );
    expect(await send(AJ)).toMatchObject({
      status: 409,
      json: { error: { message: expect.stringContaining('into a new account') } },
    });
    expect(await db.select().from(orders)).toEqual([]);
  });
});

describe('daily prices', () => {
  it('finds the London listing by ISIN and values every day', async () => {
    const { source, calls } = fakePrices({ 'EXWD.LSE': '101', 'EXGL.LSE': '6.25' });
    const { importIt, detail } = await setUp('investengine', source);
    await importIt(TRADES);
    expect(calls.sort()).toEqual([
      'closes EXGL.LSE',
      'closes EXWD.LSE',
      'rates USD',
      'search IE00EXAMPL12',
      'search IE00EXAMPL20',
    ]);
    const { values, holdings } = await detail();
    const on = (date: string) => values.find((v) => v.date === date);
    // 12.5 x 101 + 20 x 6.25 dollars at 1.25 to the pound.
    expect(on('2026-12-02')).toEqual({ date: '2026-12-02', amount: 136_250, source: 'prices' });
    expect(on('2026-12-21')?.amount).toBe(111_000);
    // The value typed in when the account was made stays.
    expect(on('2026-12-01')).toMatchObject({ amount: 100_000, source: 'manual' });
    // 1,250 for 12.5, of which 2.5 were sold.
    expect(holdings).toMatchObject([
      { name: 'Example World ETF', quantity: '10', cost: 100_000, value: 101_000 },
      { name: 'Example Gilt ETF', quantity: '20', cost: 10_000, value: 10_000 },
    ]);
  });

  it('asks for each instrument once a day, and only for new days', async () => {
    const { source, calls } = fakePrices({ 'EXWD.LSE': '101', 'EXGL.LSE': '6.25' });
    const { importIt } = await setUp('investengine', source);
    await importIt(TRADES);
    calls.length = 0;
    const deps = { db, log: silentLog, prices: source };
    await updatePrices({ ...deps, now: () => NOW });
    expect(calls).toEqual([]);
    await updatePrices({ ...deps, now: () => new Date('2026-12-22T12:00:00Z') });
    expect(calls.sort()).toEqual(['closes EXGL.LSE', 'closes EXWD.LSE', 'rates USD']);
    const [last] = (await stored()).values.slice(-1);
    // No price for the 22nd yet: the one of the day before still counts.
    expect(last).toMatchObject({ date: '2026-12-22', valueMinor: 111_000 });
  });

  it('keeps the import when the price service fails, and goes on the next time', async () => {
    const { source, state } = fakePrices({ 'EXWD.LSE': '101', 'EXGL.LSE': '6.25' });
    state.fail = new PriceError('limit_reached');
    const { importIt, detail } = await setUp('investengine', source);
    await importIt(TRADES);
    expect((await detail()).holdings).toMatchObject([{ value: null }, { value: null }]);
    state.fail = null;
    await updatePrices({ db, log: silentLog, prices: source, now: () => NOW });
    expect((await detail()).account.latest).toMatchObject({ date: '2026-12-21', amount: 111_000 });
  });

  it('gets the other prices when the service refuses one holding, and asks for that one daily', async () => {
    const { source, calls, state } = fakePrices({ 'EXWD.LSE': '101', 'EXGL.LSE': '6.25' });
    state.refusedCode = 'EXWD.LSE';
    const { importIt } = await setUp('investengine', source);
    await importIt(TRADES);
    const priced = await db.selectDistinct({ id: prices.instrumentId }).from(prices);
    expect(priced).toHaveLength(1);

    calls.length = 0;
    const deps = { db, log: silentLog, prices: source };
    await updatePrices({ ...deps, now: () => NOW });
    expect(calls).toEqual([]);
    await updatePrices({ ...deps, now: () => new Date('2026-12-22T12:00:00Z') });
    expect(calls).toContain('closes EXWD.LSE');
  });

  it('tries everything again when no holding got an answer, as after a wrong key', async () => {
    const { source, calls, state } = fakePrices({ 'EXWD.LSE': '101', 'EXGL.LSE': '6.25' });
    state.fail = new PriceError('key_refused');
    const { importIt, detail } = await setUp('investengine', source);
    await importIt(TRADES);
    expect(calls).toHaveLength(2);
    state.fail = null;
    await updatePrices({ db, log: silentLog, prices: source, now: () => NOW });
    expect((await detail()).account.latest).toMatchObject({ amount: 111_000 });
  });

  it('asks a failing service again after an hour, and not before the morning', async () => {
    const { source, calls, state } = fakePrices({});
    const { importIt } = await setUp('investengine', source);
    state.fail = new PriceError('limit_reached');
    await importIt(TRADES);
    calls.length = 0;
    let now = '';
    const job = priceJob({ db, log: silentLog, prices: source, now: () => new Date(now) });
    const callsAt = async (time: string) => {
      now = `2026-12-22T${time}:00Z`;
      await job();
      // The index of the benchmark is asked for on its own (benchmark.test.ts).
      return calls.filter((call) => !call.includes('VWRP')).length;
    };
    expect(await callsAt('05:55')).toBe(0);
    expect(await callsAt('06:00')).toBe(1);
    expect(await callsAt('06:55')).toBe(1);
    expect(await callsAt('07:00')).toBe(2);
  });

  it('adds the cash of an AJ Bell statement once every holding has a price', async () => {
    const { source } = fakePrices({ 'AA.LSE': '5', 'BB.LSE': '50', 'CC.LSE': '4.5' });
    const { accountId, browser, importIt, detail } = await setUp('ajbell', source);
    await importIt(AJ);
    const list = async () =>
      AccountPrices.parse((await browser.send('GET', `/accounts/${accountId}/prices`)).json);
    const { ready, items } = await list();
    expect(ready).toBe(true);
    expect(items.map((i) => i.name)).toEqual([
      'Example Bond Fund Acc',
      'Example Global UCITS ETF GBP',
      'Example Mining PLC',
    ]);
    const codes = ['CC.LSE', 'BB.LSE', 'AA.LSE'];
    for (const [i, item] of items.entries()) {
      // Example Mining came on the 10th: until it has a price, no later day has a value.
      expect((await detail()).account.latest?.date).toMatch(/^2026-12-0/);
      const listing = { code: codes[i], name: 'x', currency: 'GBP', isin: null };
      const answer = await browser.send(
        'PUT',
        `/instruments/${item.instrumentId}/listing`,
        listing,
      );
      expect(answer).toMatchObject({ status: 200, json: { same: null } });
    }
    expect((await list()).items[2]).toMatchObject({
      listing: 'AA.LSE',
      latest: { date: '2026-12-21', price: '5', currency: 'GBP' },
    });
    // 100 x 4.50 + 5 x 50 + 20 x 5 + 685.84 in cash.
    const [last] = (await stored()).values.slice(-1);
    expect(last).toMatchObject({ date: '2026-12-21', valueMinor: 148_584, cashMinor: 68_584 });
  });

  it('drops the old prices when another listing is picked', async () => {
    const { source } = fakePrices({ 'EXWD.LSE': '101', 'EXGL.LSE': '6.25', 'NEW.LSE': '110' });
    const { browser, importIt, detail } = await setUp('investengine', source);
    await importIt(TRADES);
    const [world] = (await detail()).holdings;
    await browser.send('PUT', `/instruments/${world?.instrumentId}/listing`, {
      ...WORLD,
      code: 'NEW.LSE',
      currency: 'GBP',
    });
    expect((await detail()).holdings[0]).toMatchObject({ value: 110_000 });
  });

  it('joins two names of one fund, and later files find it by either', async () => {
    const { source } = fakePrices({ 'EXWD.LSE': '10' });
    const { browser, importIt, detail } = await setUp('ajbell', source);
    const header = 'Date,Transaction,Description,Quantity,Amount (GBP),Reference';
    const old = `${header}\n01/12/2026,Purchase,Old Name ETF,10,90,SAMPLE10`;
    await importIt({ 'old.csv': old });
    const report = await importIt({
      'new.csv': `${header}\n05/12/2026,Purchase,New Name ETF,5,60,SAMPLE11`,
    });
    expect(report.holdings).toHaveLength(2);
    const pick = async (name: string) => {
      const id = (await detail()).holdings.find((h) => h.name === name)?.instrumentId;
      return { id, ...(await browser.send('PUT', `/instruments/${id}/listing`, WORLD)) };
    };
    expect((await pick('Old Name ETF')).json).toEqual({ same: null });
    const second = await pick('New Name ETF');
    expect(second.json).toMatchObject({ same: { name: 'Old Name ETF' } });
    const { same } = second.json as { same: { instrumentId: string } };
    await browser.send('PUT', `/fees/funds/${second.id}`, { charge: '0.22' });
    const joined = await browser.send('POST', `/instruments/${second.id}/join`, {
      into: same.instrumentId,
    });
    expect(joined.status).toBe(204);
    expect((await detail()).holdings).toMatchObject([
      { name: 'Old Name ETF', quantity: '15', cost: 15_000, value: 15_000 },
    ]);
    expect(await db.select().from(fundCharges)).toMatchObject([
      { instrumentId: same.instrumentId },
    ]);
    const third = await importIt({
      'more.csv': `${header}\n06/12/2026,Sale,New Name ETF,15,160,SAMPLE12`,
    });
    expect(third).toMatchObject({ holdings: [], incomplete: [] });
    expect(await db.select().from(instruments)).toHaveLength(1);
    expect(await db.select().from(priceListings)).toHaveLength(1);
    expect((await db.select().from(prices)).length).toBeGreaterThan(0);
  });

  it('says so when the server has no key', async () => {
    const { browser } = await setUp('ajbell');
    expect(await browser.send('GET', '/listings?q=example')).toMatchObject({
      status: 503,
      json: { error: { code: 'prices_unavailable' } },
    });
  });
});
