import type { BillsAnswer, CategoryRuleList, SpendingAnswer } from '@finance/core';
import { expect, it } from 'vitest';
import { createAccount } from '../src/db/accounts';
import type { Database } from '../src/db/client';
import { recordAccountData } from '../src/db/record';
import { categoryOfShop, categoryOfWord } from '../src/providers/bank-categories';
import type { ProviderBankPayment } from '../src/providers/types';
import { openSignedIn, openTestDb, SAMPLE_ACCOUNT } from './support';

const NOBODY = '00000000-0000-4000-8000-000000000000';
const paid = (
  ref: string,
  date: string,
  amount: number,
  more: Partial<ProviderBankPayment> = {},
): ProviderBankPayment => ({
  ref,
  date,
  amount,
  payee: 'Sample Shop',
  detail: null,
  category: null,
  ...more,
});

const account = (db: Database, name: string, currency = 'GBP') =>
  createAccount(db, {
    ...SAMPLE_ACCOUNT,
    name,
    type: 'current',
    currency,
    value: { date: '2026-12-21', amount: 100_000 },
  });
const store = (db: Database, accountId: string, bankPayments: ProviderBankPayment[], c = 'GBP') =>
  recordAccountData(
    db,
    { accountId, provider: 'sample', source: 'connection' },
    { currency: c, bankPayments },
  );

it('sorts a month, and keeps what the person picked when the bank is read again', async () => {
  const db = await openTestDb();
  const { send } = await openSignedIn(db);
  const spending = async (month = '') =>
    (await send('GET', `/spending${month}`)).json as SpendingAnswer;
  expect(await spending()).toMatchObject({ months: [], month: '2026-12', spent: 0, before: null });

  const everyday = await account(db, 'Everyday');
  const savings = await account(db, 'Savings');
  const euros = await account(db, 'Euros', 'EUR');
  const read = [
    paid('a', '2026-12-02', -1_000, { category: 'groceries' }),
    paid('b', '2026-12-03', -300, { payee: 'Corner Cafe', detail: 'Card' }),
    paid('c', '2026-12-01', -5_000, { payee: 'To savings' }),
    paid('d', '2026-11-20', -700),
    paid('e', '2026-11-22', -90),
    paid('f', '2026-10-30', -10),
  ];
  await store(db, everyday, read);
  // It left in December and is dated in November on the other side.
  await store(db, savings, [paid('c', '2026-11-30', 5_000)]);
  await store(db, euros, [paid('x', '2026-12-02', -99)], 'EUR');

  const first = await spending();
  expect(first).toMatchObject({
    months: ['2026-12', '2026-11', '2026-10'],
    spent: 1_300,
    income: 0,
    // Up to the 21st, as December is.
    before: { month: '2026-11', spent: 700 },
    notCounted: 1,
  });
  expect(first.payments.map((p) => [p.payee, p.category, p.sortedBy])).toEqual([
    ['Corner Cafe', null, null],
    ['Sample Shop', 'groceries', 'bank'],
    ['To savings', 'transfer', 'pair'],
  ]);
  expect(await spending('/2026-11')).toMatchObject({ spent: 790, before: null });
  expect((await send('GET', '/spending/2026-13')).status).toBe(404);

  const [cafe, shop] = first.payments;
  const pick = (id: string | undefined, category: string | null) =>
    send('PUT', `/spending/payments/${id}`, { category });
  expect((await pick(shop?.id, 'giving')).status).toBe(204);
  expect((await pick(NOBODY, 'giving')).status).toBe(404);
  expect((await pick(cafe?.id, 'nonsense')).status).toBe(400);
  await send('POST', '/spending/rules', { text: 'corner', category: 'shopping' });
  await send('POST', '/spending/rules', { text: 'CORNER', category: 'eating_out' });
  await store(db, everyday, read);
  expect((await spending()).categories).toEqual([
    { category: 'giving', amount: 1_000, count: 1 },
    { category: 'eating_out', amount: 300, count: 1 },
  ]);

  const { rules } = (await send('GET', '/spending/rules')).json as CategoryRuleList;
  expect(rules).toMatchObject([{ text: 'CORNER', category: 'eating_out' }]);
  expect((await send('DELETE', `/spending/rules/${rules[0]?.id}`)).status).toBe(204);
  expect((await send('DELETE', `/spending/rules/${rules[0]?.id}`)).status).toBe(404);
  await pick(shop?.id, null);
  expect((await spending()).payments[1]).toMatchObject({ category: 'groceries', sortedBy: 'bank' });
});

it('keeps bills, and says what is left after each', async () => {
  const db = await openTestDb();
  const { send } = await openSignedIn(db);
  const read = async () => (await send('GET', '/bills')).json as BillsAnswer;
  const everyday = await account(db, 'Everyday');
  const isa = await createAccount(db, { ...SAMPLE_ACCOUNT, type: 'isa_cash' });
  const months = ['2026-10-05', '2026-11-05', '2026-12-05'];
  await store(
    db,
    everyday,
    months.map((date) => paid(date, date, -8_000, { payee: 'Example Energy' })),
  );
  await store(
    db,
    isa,
    months.map((date) => paid(date, date, 500, { payee: 'Interest' })),
  );
  const { found, ...none } = await read();
  expect(none).toEqual({ accounts: [], bills: [] });
  expect(found).toMatchObject([
    { accountId: everyday, amount: -8_000, every: 'month', startsOn: '2027-01-05' },
  ]);

  const bill = { ...found[0], name: 'Energy' };
  const { json, status } = await send('POST', '/bills', bill);
  expect(status).toBe(201);
  const { id } = json as { id: string };
  expect(await read()).toEqual({
    accounts: [
      {
        id: everyday,
        name: 'Everyday',
        currency: 'GBP',
        balance: { date: '2026-12-21', amount: 100_000 },
        upcoming: [{ billId: id, date: '2027-01-05', amount: -8_000, after: 92_000 }],
      },
    ],
    bills: [{ ...bill, id, last: { date: '2026-12-05', amount: -8_000 } }],
    found: [],
  });

  expect((await send('PUT', `/bills/${id}`, { ...bill, amount: -9_000 })).status).toBe(204);
  expect((await read()).accounts[0]?.upcoming[0]?.after).toBe(91_000);
  expect((await send('PUT', `/bills/${NOBODY}`, bill)).status).toBe(404);
  expect((await send('PUT', `/bills/${id}`, { ...bill, accountId: NOBODY })).status).toBe(404);
  expect((await send('POST', '/bills', { ...bill, accountId: NOBODY })).status).toBe(404);
  expect((await send('POST', '/bills', { ...bill, amount: 0 })).status).toBe(400);
  expect((await send('DELETE', `/bills/${id}`)).status).toBe(204);
  expect((await send('DELETE', `/bills/${id}`)).status).toBe(404);
});

it('knows the words of banks and the kinds of shops', () => {
  expect(categoryOfWord('BILLS_AND_SERVICES', -1)).toBe('bills');
  expect(categoryOfWord('eating_out', -1)).toBe('eating_out');
  expect(categoryOfWord('INCOME', 1)).toBe('income');
  expect(categoryOfWord('INCOME', -1)).toBeNull();
  expect(categoryOfWord('constructor', -1)).toBeNull();
  expect(categoryOfWord(null, -1)).toBeNull();
  expect(categoryOfShop('5411')).toBe('groceries');
  expect(categoryOfShop('5814')).toBe('eating_out');
  expect(categoryOfShop('0001')).toBeNull();
  expect(categoryOfShop('54')).toBeNull();
  expect(categoryOfShop(null)).toBeNull();
});
