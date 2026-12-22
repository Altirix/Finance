import { AccountDetail, AllowanceAnswer, PaymentList } from '@finance/core';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Database } from '../src/db/client';
import { recordAccountData } from '../src/db/record';
import { openSignedIn, openTestDb, SAMPLE_ACCOUNT, type openBrowser } from './support';

let db: Database;
let browser: ReturnType<typeof openBrowser>;

beforeEach(async () => {
  db = await openTestDb();
  browser = await openSignedIn(db);
});

async function add(name: string, type: string, change: object = {}): Promise<string> {
  const answer = await browser.send('POST', '/accounts', {
    ...SAMPLE_ACCOUNT,
    name,
    type,
    ...change,
  });
  return (answer.json as { id: string }).id;
}
const payments = async (id: string) =>
  PaymentList.parse((await browser.send('GET', `/accounts/${id}/payments`)).json).payments;
const pay = (id: string, kind: string, amount: number, date = '2026-10-01') =>
  browser.send('POST', `/accounts/${id}/payments`, { date, payments: [{ kind, amount }] });
const allowances = async (year?: number) =>
  AllowanceAnswer.parse(
    (await browser.send('GET', year === undefined ? '/allowances' : `/allowances/${year}`)).json,
  );

describe('payments', () => {
  it('adds a month of a pension at once, then corrects and removes a part', async () => {
    const id = await add('Pension', 'pension_workplace');
    const answer = await browser.send('POST', `/accounts/${id}/payments`, {
      date: '2026-11-28',
      payments: [
        { kind: 'contribution', amount: 8_000 },
        { kind: 'employer_contribution', amount: 10_000 },
        { kind: 'tax_relief', amount: 2_000 },
      ],
    });
    expect(answer.status).toBe(204);
    const relief = (await payments(id)).find((p) => p.kind === 'tax_relief');
    const path = `/accounts/${id}/payments/${relief?.id}`;
    const change = { kind: 'tax_relief', date: '2026-11-29', amount: 2_500 };
    expect((await browser.send('PUT', path, change)).status).toBe(204);
    expect((await payments(id))[0]).toMatchObject(change);
    expect((await browser.send('DELETE', path)).status).toBe(204);
    expect((await browser.send('DELETE', path)).status).toBe(404);
    expect(await payments(id)).toHaveLength(2);
  });

  it.each([
    ['money out above zero', 'withdrawal', 5, undefined, 400],
    ['money in below zero', 'contribution', -5, undefined, 400],
    ['nothing', 'contribution', 0, undefined, 400],
    ['a dividend', 'dividend', 5, undefined, 400],
    ['a day in the future', 'contribution', 5, '2026-12-22', 422],
  ])('refuses %s', async (_what, kind, amount, date, status) => {
    const id = await add('ISA', 'isa_stocks');
    expect((await pay(id, kind, amount, date)).status).toBe(status);
    expect(await payments(id)).toEqual([]);
  });

  it('keeps a correction of a payment that a file gave, and cannot remove it', async () => {
    const id = await add('ISA', 'isa_stocks');
    const read = () =>
      recordAccountData(
        db,
        { accountId: id, provider: 'sample', source: 'file' },
        {
          currency: 'GBP',
          cashFlows: [
            {
              ref: 'row-1',
              kind: 'contribution',
              date: '2026-10-01',
              amount: 900_000,
              instrument: null,
              note: null,
            },
          ],
        },
      );
    await read();
    const [payment] = await payments(id);
    expect(payment).toMatchObject({ source: 'file', removable: false });
    expect((await allowances()).summary.isa.used).toBe(900_000);
    const path = `/accounts/${id}/payments/${payment?.id}`;
    expect((await browser.send('DELETE', path)).status).toBe(404);
    await browser.send('PUT', path, { kind: 'transfer_in', date: '2026-10-01', amount: 900_000 });
    await read();
    expect(await payments(id)).toMatchObject([{ kind: 'transfer_in', source: 'manual' }]);
    expect((await allowances()).summary.isa.used).toBe(0);
  });

  it('does not reach a payment through another account', async () => {
    const mine = await add('ISA', 'isa_stocks');
    const other = await add('Other', 'isa_stocks');
    await pay(mine, 'contribution', 5);
    const [payment] = await payments(mine);
    const path = `/accounts/${other}/payments/${payment?.id}`;
    expect((await browser.send('DELETE', path)).status).toBe(404);
    expect(await payments(mine)).toHaveLength(1);
  });
});

describe('transfers', () => {
  const transfer = (from: string | null, to: string | null, change: object = {}) =>
    browser.send('POST', '/transfers', {
      from: from === null ? null : { accountId: from, date: '2026-11-01' },
      to: to === null ? null : { accountId: to, date: '2026-11-04' },
      amount: 70_000,
      note: null,
      emptied: false,
      ...change,
    });

  it('links both sides, empties the old account and uses no allowance', async () => {
    const old = await add('Old', 'pension_workplace', {
      value: { date: '2026-10-01', amount: 70_000 },
    });
    const next = await add('New', 'pension_workplace');
    expect((await transfer(old, next, { emptied: true })).status).toBe(204);
    expect(await payments(old)).toMatchObject([
      { kind: 'transfer_out', amount: -70_000, date: '2026-11-01', counterpart: { name: 'New' } },
    ]);
    const [arrived] = await payments(next);
    expect(arrived).toMatchObject({ kind: 'transfer_in', amount: 70_000, date: '2026-11-04' });
    expect(arrived?.counterpart?.accountId).toBe(old);
    const { account } = AccountDetail.parse((await browser.send('GET', `/accounts/${old}`)).json);
    expect(account.latest).toMatchObject({ date: '2026-11-01', amount: 0 });
    expect((await allowances()).summary.pension.used).toBe(0);

    await browser.send('DELETE', `/accounts/${next}/payments/${arrived?.id}`);
    expect(await payments(old)).toEqual([]);
  });

  it('comes from a provider that is not in the app', async () => {
    const id = await add('New', 'pension_workplace');
    expect((await transfer(null, id, { note: 'Example Life' })).status).toBe(204);
    expect(await payments(id)).toMatchObject([
      { kind: 'transfer_in', note: 'Example Life', counterpart: null },
    ]);
  });

  it('comes apart when one side turns out to be a payment', async () => {
    const a = await add('A', 'isa_cash');
    const b = await add('B', 'isa_stocks');
    await transfer(a, b);
    const [side] = await payments(b);
    await browser.send('PUT', `/accounts/${b}/payments/${side?.id}`, {
      kind: 'contribution',
      date: '2026-11-04',
      amount: 70_000,
    });
    expect(await payments(a)).toMatchObject([{ kind: 'transfer_out', counterpart: null }]);
    expect(await payments(b)).toMatchObject([{ kind: 'contribution', counterpart: null }]);
  });

  it('refuses a move that is not a transfer', async () => {
    const bank = await add('Bank', 'current');
    const isa = await add('ISA', 'isa_stocks');
    const dollars = await add('Dollars', 'isa_stocks', { currency: 'USD' });
    expect((await transfer(bank, isa)).status).toBe(422);
    expect((await transfer(isa, dollars)).status).toBe(422);
    expect((await transfer(isa, isa)).status).toBe(400);
    expect((await transfer(null, null)).status).toBe(400);
    const none = '00000000-0000-4000-8000-000000000000';
    expect((await transfer(none, isa)).status).toBe(404);
    expect(await payments(isa)).toEqual([]);
  });
});

describe('allowances', () => {
  const setYear = (year: number, change: object = {}) =>
    browser.send('PUT', `/allowances/${year}`, {
      pensionLimit: 'standard',
      taperedLimit: null,
      pensionTotal: null,
      ...change,
    });

  it('opens this tax year and the ones with payments', async () => {
    const id = await add('ISA', 'isa_stocks');
    await pay(id, 'contribution', 500_000);
    await pay(id, 'contribution', 100_000, '2021-05-01');
    const answer = await allowances();
    expect(answer.years).toEqual([2026, 2025, 2024, 2023, 2022, 2021]);
    expect(answer.summary).toMatchObject({ year: 2026, isa: { used: 500_000, left: 1_500_000 } });
    expect((await allowances(2021)).summary.isa.used).toBe(100_000);
  });

  it('stores the total of an earlier year and carries what is left of it', async () => {
    await add('Pension', 'pension_workplace');
    expect((await setYear(2025, { pensionTotal: 4_500_000 })).status).toBe(204);
    expect((await allowances()).summary.pension.leftWithCarried).toBe(7_500_000);
    await setYear(2025);
    expect((await allowances()).summary.pension.leftWithCarried).toBe(6_000_000);
  });

  it('gives a flexible ISA its room back', async () => {
    const id = await add('ISA', 'isa_stocks', { flexible: true });
    await pay(id, 'contribution', 500_000);
    await pay(id, 'withdrawal', -200_000);
    expect((await allowances()).summary.isa.used).toBe(300_000);
    await browser.send('PATCH', `/accounts/${id}`, { flexible: false });
    expect((await allowances()).summary.isa.used).toBe(500_000);
  });

  it('refuses facts that cannot be right', async () => {
    expect((await setYear(2026, { pensionTotal: 5 })).status).toBe(400);
    expect((await setYear(2025, { pensionLimit: 'tapered' })).status).toBe(400);
    expect((await setYear(2025, { pensionLimit: 'tapered', taperedLimit: 5 })).status).toBe(422);
    expect((await setYear(2027)).status).toBe(404);
    expect((await browser.send('GET', '/allowances/2016')).status).toBe(404);
  });
});

describe('interest', () => {
  const setBand = (year: number, band: string | null) =>
    browser.send('PUT', `/allowances/${year}/tax-band`, { band });

  it('is recorded like a payment and measured against the band of its year', async () => {
    const id = await add('Savings', 'savings');
    expect((await pay(id, 'interest', 30_000)).status).toBe(204);
    await pay(id, 'interest', 1_000, '2026-04-05');
    expect(await payments(id)).toMatchObject([
      { kind: 'interest', removable: true },
      { kind: 'interest' },
    ]);
    expect((await allowances()).interest).toMatchObject({ total: 30_000, allowance: null });
    expect((await setBand(2026, 'higher')).status).toBe(204);
    expect((await allowances()).interest.allowance).toEqual({
      limit: 50_000,
      used: 30_000,
      left: 20_000,
    });
    expect((await allowances(2025)).interest).toMatchObject({ band: null, total: 1_000 });
    await setBand(2026, null);
    expect((await allowances()).interest.band).toBeNull();
  });

  it('keeps the band and the pension facts of a year apart', async () => {
    const facts = { pensionLimit: 'standard', taperedLimit: null, pensionTotal: 700_000 };
    await setBand(2025, 'basic');
    await browser.send('PUT', '/allowances/2025', facts);
    await setBand(2025, 'additional');
    const answer = await allowances(2025);
    expect(answer.facts).toEqual(facts);
    expect(answer.interest.band).toBe('additional');
  });

  it('refuses interest below zero, an unknown band and a year to come', async () => {
    const id = await add('Savings', 'savings');
    expect((await pay(id, 'interest', -5)).status).toBe(400);
    expect((await setBand(2026, 'none')).status).toBe(400);
    expect((await setBand(2027, 'basic')).status).toBe(404);
  });
});
