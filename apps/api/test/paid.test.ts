import { PaidHistoryAnswer } from '@finance/core';
import { expect, it } from 'vitest';
import { openBrowser, openSignedIn, openTestDb, SAMPLE_ACCOUNT } from './support';

it('adds up the payments of each tax year and links both sides of a transfer', async () => {
  const db = await openTestDb();
  const browser = await openSignedIn(db);
  const add = async (name: string, type: string) => {
    const answer = await browser.send('POST', '/accounts', { ...SAMPLE_ACCOUNT, name, type });
    return (answer.json as { id: string }).id;
  };
  const old = await add('Old', 'pension_workplace');
  const next = await add('New', 'pension_personal');
  const pay = (id: string, kind: string, amount: number, date: string) =>
    browser.send('POST', `/accounts/${id}/payments`, { date, payments: [{ kind, amount }] });
  await pay(old, 'contribution', 1_000, '2026-04-05');
  await pay(next, 'contribution', 2_000, '2026-04-06');
  await pay(next, 'withdrawal', -300, '2026-10-01');
  await browser.send('POST', '/transfers', {
    from: { accountId: old, date: '2026-11-01' },
    to: { accountId: next, date: '2026-11-03' },
    amount: 9_000,
    note: null,
    emptied: false,
  });

  const { total, accounts } = PaidHistoryAnswer.parse((await browser.send('GET', '/paid')).json);
  expect(total).toMatchObject([
    { year: 2026, own: 2_000, out: 300, transferIn: 0, transferOut: 0 },
    { year: 2025, own: 1_000, out: 0 },
  ]);
  expect(accounts.map((a) => [a.name, a.years[0]?.transferIn, a.years[0]?.transferOut])).toEqual([
    ['Old', 0, 9_000],
    ['New', 9_000, 0],
  ]);
  expect((await openBrowser(db).send('GET', '/paid')).status).toBe(401);
});
