import { AccountDetail, AccountList } from '@finance/core';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Database } from '../src/db/client';
import { openSignedIn, openTestDb, type openBrowser, SAMPLE_ACCOUNT } from './support';

let db: Database;
let browser: ReturnType<typeof openBrowser>;

beforeEach(async () => {
  db = await openTestDb();
  browser = await openSignedIn(db);
});

async function add(change: object = {}): Promise<string> {
  const answer = await browser.send('POST', '/accounts', { ...SAMPLE_ACCOUNT, ...change });
  expect(answer.status).toBe(201);
  return (answer.json as { id: string }).id;
}
const list = async () => AccountList.parse((await browser.send('GET', '/accounts')).json).accounts;
const read = async (id: string) =>
  AccountDetail.parse((await browser.send('GET', `/accounts/${id}`)).json);

describe('accounts', () => {
  it('adds an account by hand and lists it with its value', async () => {
    const id = await add();
    await add({ name: 'Second' });
    const accounts = await list();
    expect(accounts.map((a) => a.name)).toEqual(['Sample ISA', 'Second']);
    expect(accounts[0]).toMatchObject({
      id,
      type: 'isa_stocks',
      latest: { date: '2026-12-01', amount: 100_000, source: 'manual' },
    });
  });

  it('adds an account without a value, for files to fill', async () => {
    const id = await add({ institution: 'ajbell', value: undefined });
    expect(await read(id)).toMatchObject({ account: { latest: null }, values: [] });
  });

  it('keeps a value for each day and shows the newest', async () => {
    const id = await add();
    await browser.send('PUT', `/accounts/${id}/values/2026-12-20`, { amount: 120_000 });
    await browser.send('PUT', `/accounts/${id}/values/2026-11-01`, { amount: 90_000 });
    await browser.send('PUT', `/accounts/${id}/values/2026-12-20`, { amount: 121_000 });
    expect((await read(id)).values.map((v) => [v.date, v.amount])).toEqual([
      ['2026-12-20', 121_000],
      ['2026-12-01', 100_000],
      ['2026-11-01', 90_000],
    ]);
    expect((await list())[0]?.latest?.amount).toBe(121_000);
  });

  it('still lists an account whose values were all removed', async () => {
    const id = await add();
    expect((await browser.send('DELETE', `/accounts/${id}/values/2026-12-01`)).status).toBe(204);
    expect((await list())[0]?.latest).toBeNull();
    expect((await browser.send('DELETE', `/accounts/${id}/values/2026-12-01`)).status).toBe(404);
  });

  it('changes the name, provider and type, never the currency', async () => {
    const id = await add();
    await browser.send('PATCH', `/accounts/${id}`, { name: 'Renamed', type: 'isa_cash' });
    expect((await read(id)).account).toMatchObject({ name: 'Renamed', type: 'isa_cash' });
    expect((await browser.send('PATCH', `/accounts/${id}`, { currency: 'USD' })).status).toBe(400);
  });

  it('saves the values of several accounts at once, or none of them', async () => {
    const first = await add();
    const second = await add({ name: 'Second' });
    const save = (ids: string[], date = '2026-12-20') =>
      browser.send('POST', '/accounts/values', {
        date,
        values: ids.map((accountId, i) => ({ accountId, amount: i + 1 })),
      });
    expect((await save([first, second])).status).toBe(204);
    expect((await list()).map((a) => a.latest?.amount)).toEqual([1, 2]);
    const none = '00000000-0000-4000-8000-000000000000';
    expect((await save([second, none])).status).toBe(404);
    expect((await save([first, first])).status).toBe(400);
    expect((await save([first], '2026-12-22')).status).toBe(422);
    expect((await list()).map((a) => a.latest?.amount)).toEqual([1, 2]);
  });

  it('removes an account with its values', async () => {
    const id = await add();
    expect((await browser.send('DELETE', `/accounts/${id}`)).status).toBe(204);
    expect((await browser.send('GET', `/accounts/${id}`)).status).toBe(404);
    expect(await list()).toEqual([]);
  });

  it.each([
    ['an unknown type', { type: 'gold' }, 400],
    ['an unknown currency', { currency: 'GBX' }, 400],
    ['an empty name', { name: '  ' }, 400],
    ['part of a penny', { value: { date: '2026-12-01', amount: 1.5 } }, 400],
    ['a day that does not exist', { value: { date: '2026-02-30', amount: 1 } }, 400],
    ['a day in the future', { value: { date: '2026-12-22', amount: 1 } }, 422],
  ])('refuses %s', async (_what, change, status) => {
    const answer = await browser.send('POST', '/accounts', { ...SAMPLE_ACCOUNT, ...change });
    expect(answer.status).toBe(status);
    expect(await list()).toEqual([]);
  });

  it('answers 404 for an id or a page that is not there', async () => {
    const none = '00000000-0000-4000-8000-000000000000';
    expect((await browser.send('GET', `/accounts/${none}`)).status).toBe(404);
    expect((await browser.send('PATCH', `/accounts/${none}`, {})).status).toBe(404);
    expect((await browser.send('GET', '/accounts/nonsense')).status).toBe(404);
    expect(
      (await browser.send('PUT', `/accounts/${none}/values/2026-12-01`, { amount: 1 })).status,
    ).toBe(404);
    expect((await browser.send('GET', '/nothing')).status).toBe(404);
  });
});
