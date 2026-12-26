import {
  AccountGrowth,
  AllowanceAnswer,
  GainsAnswer,
  InstrumentDetail,
  PositionList,
  TotalGrowth,
} from '@finance/core';
import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { createAccount } from '../src/db/accounts';
import type { Database } from '../src/db/client';
import { recordAccountData } from '../src/db/record';
import { sessions } from '../src/db/schema/index';
import type { AccountData, ProviderInstrument, ProviderOrder } from '../src/providers/types';
import { openBrowser, openTestDb, SAMPLE_ACCOUNT } from './support';

const FUND: ProviderInstrument = {
  kind: 'fund',
  name: 'Example Fund',
  symbol: null,
  isin: 'GB00EXAMPL12',
  localId: 'fund-1',
};
const OTHER: ProviderInstrument = { ...FUND, name: 'Other Fund', isin: null, localId: 'fund-2' };

let db: Database;
let browser: ReturnType<typeof openBrowser>;
beforeEach(async () => {
  db = await openTestDb();
  browser = openBrowser(db);
  await db.insert(sessions).values({
    tokenHash: createHash('sha256').update('test-token').digest('hex'),
    createdAt: new Date('2026-12-21T00:00:00Z'),
    expiresAt: new Date('2027-01-20T00:00:00Z'),
  });
  browser.setCookie('__Host-finance=test-token');
});

const get = async (path: string) => (await browser.send('GET', path)).json;
const total = async (query = '') => TotalGrowth.parse(await get(`/growth${query}`));
const add = (change: Partial<typeof SAMPLE_ACCOUNT> = {}) =>
  createAccount(db, { ...SAMPLE_ACCOUNT, ...change });
const record = (
  accountId: string,
  data: Omit<AccountData, 'currency'>,
  source: 'file' | 'prices' = 'file',
) => recordAccountData(db, { accountId, provider: 'one', source }, { currency: 'GBP', ...data });
const held = (date: string, value: number | null, cost: number | null, quantity = '10') => ({
  holdings: { date, items: [{ instrument: FUND, quantity, cost, value }] },
});
const order = (change: Partial<ProviderOrder>): ProviderOrder => ({
  ref: 'one',
  instrument: FUND,
  side: 'buy',
  executedAt: new Date('2026-12-02T10:00:00Z'),
  quantity: '10',
  unitPrice: '50',
  priceCurrency: 'GBP',
  total: 50_000,
  fees: 0,
  ...change,
});

describe('growth', () => {
  it('keeps payments apart from growth, in one account and in the total', async () => {
    const id = await add();
    await add({ name: 'Second' });
    await record(id, {
      values: [{ date: '2026-12-20', total: 153_000, cash: 0 }],
      cashFlows: [
        {
          ref: 'pay',
          kind: 'contribution',
          date: '2026-12-02',
          amount: 50_000,
          instrument: null,
          note: null,
        },
      ],
    });
    const { growth } = AccountGrowth.parse(await get(`/accounts/${id}/growth`));
    expect(growth?.summary).toMatchObject({ paidIn: 50_000, gain: 3_000, hasPayments: true });
    expect(growth?.summary.returned).toBeCloseTo(0.02, 10);

    const all = await total();
    expect(all.growth?.summary).toMatchObject({ start: 200_000, gain: 3_000, value: 253_000 });
    expect(all.accounts.map((a) => a.summary.gain)).toEqual([3_000, 0]);
    expect((await total('?from=2026-12-20')).growth?.summary.gain).toBe(0);
  });

  it('leaves out bank accounts and other currencies', async () => {
    const bank = await add({ type: 'current' });
    await add({ currency: 'USD' });
    const { date, amount } = SAMPLE_ACCOUNT.value;
    expect(await total()).toEqual({
      growth: null,
      past: [],
      accounts: [],
      worth: [{ date, owned: amount, owed: 0 }],
    });
    expect(await get(`/accounts/${bank}/growth`)).toEqual({ growth: null, past: null });
  });

  it('puts homes and debts in the net worth, and in no growth', async () => {
    const at = (date: string, amount: number) => ({ value: { date, amount } });
    await add(at('2026-12-01', 100_000));
    const home = await add({ type: 'home', ...at('2026-12-01', 30_000_000) });
    const mortgage = await add({ type: 'mortgage', ...at('2026-12-10', -20_000_000) });
    const { growth, accounts, worth } = await total();
    expect(growth?.summary.value).toBe(100_000);
    expect(accounts.map((a) => a.id)).not.toContain(home);
    expect(accounts).toHaveLength(1);
    expect(worth).toEqual([
      { date: '2026-12-01', owned: 30_100_000, owed: 0 },
      { date: '2026-12-10', owned: 30_100_000, owed: 20_000_000 },
    ]);
    expect((await total('?from=2026-12-12')).worth).toEqual([
      { date: '2026-12-12', owned: 30_100_000, owed: 20_000_000 },
    ]);
    expect(await get(`/accounts/${mortgage}/growth`)).toEqual({ growth: null, past: null });
  });

  it('counts orders as payments for values made from prices with no cash', async () => {
    const id = await add({ value: { date: '2026-11-01', amount: 1 } });
    await browser.send('DELETE', `/accounts/${id}/values/2026-11-01`);
    await record(
      id,
      {
        values: [
          { date: '2026-12-01', total: 100_000, cash: null },
          { date: '2026-12-02', total: 151_000, cash: null },
        ],
        orders: [order({ fees: 100 })],
      },
      'prices',
    );
    const summary = async () =>
      AccountGrowth.parse(await get(`/accounts/${id}/growth`)).growth?.summary;
    expect(await summary()).toMatchObject({ paidIn: 50_000, gain: 1_000, costs: 100 });
    // A cash statement that starts later brings no growth.
    await record(id, { values: [{ date: '2026-12-03', total: 172_000, cash: 20_000 }] }, 'prices');
    expect(await summary()).toMatchObject({ paidIn: 70_000, gain: 2_000 });
  });

  it('refuses a wrong day and an unknown account', async () => {
    expect((await browser.send('GET', '/growth?from=soon')).status).toBe(400);
    const none = '00000000-0000-4000-8000-000000000000';
    expect((await browser.send('GET', `/accounts/${none}/growth`)).status).toBe(404);
    expect((await browser.send('GET', `/holdings/${none}`)).status).toBe(404);
    expect((await openBrowser(db).send('GET', '/growth')).status).toBe(401);
    expect((await openBrowser(db).send('GET', '/holdings')).status).toBe(401);
  });
});

describe('holdings', () => {
  const positions = async () => PositionList.parse(await get('/holdings')).positions;
  const instrument = async () => {
    const id = (await positions()).find((p) => p.name === FUND.name)?.instrumentId;
    return InstrumentDetail.parse(await get(`/holdings/${id}`));
  };

  it('works out a missing cost from the orders', async () => {
    const id = await add();
    await record(id, { ...held('2026-12-10', 60_000, null), orders: [order({})] });
    expect(await positions()).toMatchObject([
      { accountName: 'Sample ISA', quantity: '10', cost: 50_000, value: 60_000 },
    ]);
    expect((await instrument()).history).toMatchObject([{ value: 60_000, cost: 50_000 }]);
    await record(id, held('2026-12-11', 60_000, null, '11'));
    expect(await positions()).toMatchObject([{ cost: null }]);
  });

  it('adds up one fund over the accounts that hold it', async () => {
    const [a, b] = [await add(), await add({ name: 'Second' })];
    const dollars = await add({ name: 'Dollars', currency: 'USD' });
    await record(a, { ...held('2026-12-01', 50_000, 40_000), orders: [order({})] });
    await record(b, held('2026-12-05', 7_000, 6_000, '1'));
    await record(a, held('2026-12-10', 55_000, 40_000));
    await record(b, held('2026-12-11', null, null, '1'));
    await recordAccountData(
      db,
      { accountId: dollars, provider: 'one', source: 'file' },
      { currency: 'USD', ...held('2026-12-10', 1, 1) },
    );
    const detail = await instrument();
    expect(detail).toMatchObject({ currency: 'GBP', orders: [{ date: '2026-12-02' }] });
    expect(detail.positions.map((p) => p.accountName)).toEqual(['Sample ISA', 'Second']);
    expect(detail.history).toEqual([
      { date: '2026-12-01', value: 50_000, cost: 40_000 },
      { date: '2026-12-05', value: 57_000, cost: 46_000 },
      { date: '2026-12-10', value: 62_000, cost: 46_000 },
      { date: '2026-12-11', value: 62_000, cost: 46_000 },
    ]);
  });

  it('ends the history when the fund was sold', async () => {
    const id = await add();
    await record(id, held('2026-12-01', 50_000, 40_000));
    const other = { instrument: OTHER, quantity: '1', cost: null, value: 1_000 };
    const key = (await positions())[0]?.instrumentId;
    await record(id, { holdings: { date: '2026-12-05', items: [other] } });
    await record(id, { holdings: { date: '2026-12-08', items: [] } });
    const detail = InstrumentDetail.parse(await get(`/holdings/${key}`));
    expect(detail.positions).toEqual([]);
    expect(detail.history).toEqual([
      { date: '2026-12-01', value: 50_000, cost: 40_000 },
      { date: '2026-12-05', value: 0, cost: 0 },
    ]);
  });
});

describe('gains', () => {
  const sale = order({
    ref: 'two',
    side: 'sell',
    quantity: '4',
    total: 30_000,
    executedAt: new Date('2026-12-10T10:00:00Z'),
  });
  const dividend = (ref: string, instrument: ProviderInstrument | null) => ({
    ref,
    kind: 'dividend' as const,
    date: '2026-12-12',
    amount: 500,
    instrument,
    note: null,
  });

  it('splits them into sold, held and paid out', async () => {
    const isa = await add();
    const general = await add({ name: 'General', type: 'general' });
    await add({ name: 'Dollars', currency: 'USD' });
    await record(isa, {
      ...held('2026-12-20', 36_000, 30_000, '6'),
      orders: [order({}), sale],
      cashFlows: [dividend('a', FUND), dividend('b', null)],
    });
    await record(general, { ...held('2026-12-20', 6_000, 5_000, '1'), orders: [sale] });
    const answer = GainsAnswer.parse(await get('/gains'));
    const sheltered = { year: 2026, sheltered: true };
    expect(answer).toMatchObject({
      holdings: [
        {
          name: 'Example Fund',
          held: true,
          unrealised: 7_000,
          years: [
            { year: 2026, sheltered: false, realised: 0, proceeds: 30_000, unknownSales: 1 },
            { ...sheltered, realised: 10_000, dividends: 500, unknownSales: 0 },
          ],
        },
      ],
      otherDividends: [{ ...sheltered, dividends: 500 }],
    });
    const id = answer.holdings[0]?.instrumentId;
    const detail = InstrumentDetail.parse(await get(`/holdings/${id}`));
    expect(detail.gains.years).toEqual(answer.holdings[0]?.years);
  });

  it('needs a sign-in, and is empty at first', async () => {
    expect((await openBrowser(db).send('GET', '/gains')).status).toBe(401);
    expect(await get('/gains')).toEqual({ holdings: [], otherDividends: [] });
  });
});

describe('dividends and capital gains against their allowances', () => {
  const allowances = async (year: number) =>
    AllowanceAnswer.parse(await get(`/allowances/${year}`));
  const sell = (change: Partial<ProviderOrder>) =>
    order({ ref: 'sale', side: 'sell', executedAt: new Date('2026-08-01T10:00:00Z'), ...change });
  const buy = order({ executedAt: new Date('2025-05-01T10:00:00Z') });
  const dividend = {
    ref: 'dividend',
    kind: 'dividend' as const,
    date: '2026-07-01',
    amount: 60_000,
    instrument: FUND,
    note: null,
  };

  it('reports what general accounts sold and were paid, and leaves ISAs out', async () => {
    for (const type of ['general', 'isa_stocks'] as const) {
      await record(await add({ type }), {
        orders: [buy, sell({ total: 450_000 })],
        cashFlows: [dividend],
      });
    }
    await browser.send('PUT', '/allowances/2026/tax-band', { band: 'higher' });
    const { dividends, capitalGains } = await allowances(2026);
    expect(dividends).toMatchObject({ total: 60_000, tax: { amount: 3_575 } });
    expect(capitalGains).toMatchObject({
      sales: [{ name: FUND.name, date: '2026-08-01', proceeds: 450_000, cost: 50_000 }],
      taxable: 100_000,
      tax: { amount: 24_000 },
      mustReport: 'gains',
      notCounted: 0,
    });
    expect((await allowances(2025)).capitalGains.sales).toEqual([]);
    expect((await allowances(2025)).taxReturn).toEqual({ dividends: [], gains: [] });
  });

  it('splits them as a tax return asks', async () => {
    const accountId = await add({ type: 'general' });
    const coin = { ...OTHER, kind: 'crypto' as const, name: 'Examplecoin', symbol: 'EXA' };
    await record(accountId, {
      orders: [
        buy,
        sell({ total: 450_000 }),
        { ...buy, ref: 'coin', instrument: coin },
        sell({ ref: 'coin sale', instrument: coin, total: 40_000 }),
      ],
      cashFlows: [dividend, { ...dividend, ref: 'none', amount: 700, instrument: null }],
    });
    expect((await allowances(2026)).taxReturn).toMatchObject({
      dividends: [
        { place: 'fund', amount: 60_000, payers: [FUND.name] },
        { place: 'unknown', amount: 700, payers: [] },
      ],
      gains: [
        { place: 'listed', disposals: 1, proceeds: 450_000, costs: 50_000, gains: 400_000 },
        { place: 'crypto', disposals: 1, losses: 10_000 },
      ],
    });
  });

  it('opens the year of an old sale and carries its loss on until the person corrects it', async () => {
    const at = (day: string) => new Date(`${day}T10:00:00Z`);
    await record(await add({ type: 'general' }), {
      orders: [
        order({ executedAt: at('2015-05-01') }),
        sell({ executedAt: at('2019-05-01'), total: 20_000 }),
      ],
    });
    const now = await allowances(2026);
    expect(now.years.at(-1)).toBe(2019);
    expect(now.capitalGains.earlier).toEqual({ losses: 30_000, given: false, used: 0 });

    const set = (amount: number | null) =>
      browser.send('PUT', '/allowances/2026/earlier-losses', { amount });
    await browser.send('PUT', '/allowances/2026/tax-band', { band: 'basic' });
    expect((await set(12_345)).status).toBe(204);
    const given = await allowances(2026);
    expect(given.capitalGains.earlier).toEqual({ losses: 12_345, given: true, used: 0 });
    expect(given.interest.band).toBe('basic');
    await set(null);
    expect((await allowances(2026)).capitalGains.earlier.given).toBe(false);
    expect((await set(-1)).status).toBe(400);
    expect(
      (await browser.send('PUT', '/allowances/2027/earlier-losses', { amount: 1 })).status,
    ).toBe(404);
  });

  it('counts the accounts in another currency that sold something', async () => {
    const orders = [buy, sell({})];
    const inDollars = { currency: 'USD', orders };
    const target = { provider: 'one', source: 'file' as const };
    for (const type of ['general', 'isa_stocks'] as const) {
      const accountId = await add({ type, currency: 'USD' });
      await recordAccountData(db, { accountId, ...target }, inDollars);
    }
    expect((await allowances(2026)).capitalGains).toMatchObject({ sales: [], notCounted: 1 });
    expect((await allowances(2025)).capitalGains.notCounted).toBe(0);
  });
});

it('knows the cost of shares that a merger brought', async () => {
  const id = await add({ type: 'isa_lifetime' });
  await record(id, {
    ...held('2026-12-20', 90_000, null, '20'),
    orders: [order({ quantity: '3', total: 10_000 }), order({ ref: 'two', instrument: OTHER })],
  });
  const cost = async () => PositionList.parse(await get('/holdings')).positions[0]?.cost;
  expect(await cost()).toBeNull();

  const merger = {
    shareMoves: [
      { ref: 'out', instrument: OTHER, kind: 'swap', date: '2026-12-10', quantity: '-10' },
      { ref: 'in', instrument: FUND, kind: 'swap', date: '2026-12-10', quantity: '17' },
    ],
  } satisfies Partial<AccountData>;
  await record(id, merger);
  await record(id, merger);
  expect(await cost()).toBe(60_000);
  const [position] = PositionList.parse(await get('/holdings')).positions;
  const detail = InstrumentDetail.parse(await get(`/holdings/${position?.instrumentId}`));
  expect(detail.history.at(-1)).toMatchObject({ value: 90_000, cost: 60_000 });
  expect(detail.gains).toMatchObject({ unrealised: 30_000, years: [] });
  expect(detail.orders).toHaveLength(1);
});
