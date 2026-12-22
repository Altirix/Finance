import { describe, expect, it } from 'vitest';
import { lunchFlow } from '../src/providers/lunchflow';
import { starling } from '../src/providers/starling';
import { wise } from '../src/providers/wise';
import { contextWith, fakeInternet, readAllHistory, type Asked } from './provider-support';

const credentials = { token: 'made-up-token' };
const TODAY = '2026-12-21';
type Routes = Parameters<typeof fakeInternet>[0];
const status = (code: number) => () => Response.json({}, { status: code });

describe('Starling', () => {
  const HOST = 'api.starlingbank.com/api/v2';
  const READ = ['account:read', 'account-list:read', 'balance:read', 'transaction:read'];
  const account = (accountUid: string, more: object = {}) => ({
    accountUid,
    accountType: 'PRIMARY',
    defaultCategory: `${accountUid}-main`,
    currency: 'GBP',
    createdAt: '2025-06-01T09:00:00.000Z',
    name: 'Personal',
    ...more,
  });
  const pounds = (minorUnits: number) => ({ currency: 'GBP', minorUnits });
  const paid = (feedItemUid: string, more: object = {}) => ({
    feedItemUid,
    amount: pounds(321),
    direction: 'IN',
    source: 'INTEREST_PAYMENT',
    status: 'SETTLED',
    transactionTime: '2026-11-30T23:30:00.000Z',
    ...more,
  });
  const routes = (more: Routes = {}): Routes => ({
    [`${HOST}/identity/token`]: () => ({ scopes: READ }),
    [`${HOST}/accounts`]: () => ({ accounts: [account('a1')] }),
    [`${HOST}/accounts/a1/balance`]: () => ({
      effectiveBalance: pounds(10_000),
      totalEffectiveBalance: pounds(25_000),
    }),
    ...more,
  });
  const readNow = (more: Routes = {}) =>
    starling.readNow(contextWith(fakeInternet(routes(more)).fetch, { credentials }));

  it('reads each balance with its Spaces, and leaves a loan out', async () => {
    const { fetch, asked } = fakeInternet(
      routes({
        [`${HOST}/accounts`]: () => ({
          accounts: [
            account('a1'),
            account('a2', { accountType: 'FIXED_TERM_DEPOSIT', name: 'Starling fixed' }),
            account('a3', { accountType: 'LOAN' }),
          ],
        }),
        [`${HOST}/accounts/a2/balance`]: () => ({ totalEffectiveBalance: pounds(-5) }),
      }),
    );
    expect(await starling.readNow(contextWith(fetch, { credentials }))).toEqual([
      {
        externalId: 'a1',
        name: 'Starling Personal',
        institution: 'starling',
        type: 'current',
        data: { currency: 'GBP', values: [{ date: TODAY, total: 25_000, cash: 25_000 }] },
      },
      {
        externalId: 'a2',
        name: 'Starling fixed',
        institution: 'starling',
        type: 'savings',
        data: { currency: 'GBP', values: [{ date: TODAY, total: -5, cash: -5 }] },
      },
    ]);
    expect(asked.every((a) => a.headers.get('authorization') === 'Bearer made-up-token')).toBe(
      true,
    );
    expect(asked.every((a) => a.method === 'GET')).toBe(true);
  });

  it('refuses a token that can do more than read', async () => {
    const scopes = [...READ, 'pay-local:create'];
    await expect(readNow({ [`${HOST}/identity/token`]: () => ({ scopes }) })).rejects.toMatchObject(
      { problem: 'key_too_powerful' },
    );
  });

  it.each([
    ['identity/token', 401, 'key_refused'],
    ['identity/token', 403, 'unexpected'],
    ['accounts', 401, 'key_refused'],
    ['accounts', 403, 'key_lacks_access'],
    ['accounts', 404, 'unexpected'],
  ])('says what is wrong when %s answers %i', async (path, code, problem) => {
    await expect(readNow({ [`${HOST}/${path}`]: status(code) })).rejects.toMatchObject({ problem });
  });

  it('reads payments and interest, a year at a time, then only what is new', async () => {
    const feed = `${HOST}/feed/account/a1/settled-transactions-between`;
    const { fetch, asked } = fakeInternet(
      routes({
        [feed]: ({ query }: Asked) => ({
          feedItems: query.get('minTransactionTimestamp')?.startsWith('2025')
            ? [
                paid('shop', {
                  source: 'MASTER_CARD',
                  direction: 'OUT',
                  counterPartyName: ' Sample   Shop ',
                  reference: 'SAMPLE SHOP 12',
                  spendingCategory: 'GROCERIES',
                }),
                paid('charged', { direction: 'OUT' }),
                paid('space', { source: 'INTERNAL_TRANSFER' }),
                paid('pending', { status: 'PENDING' }),
                paid('euros', { amount: { currency: 'EUR', minorUnits: 5 } }),
                paid('nothing', { amount: pounds(0) }),
              ]
            : [paid('i1'), paid('i2', { settlementTime: '2026-12-01T10:00:00.000Z' })],
        }),
      }),
    );
    const context = contextWith(fetch, {
      credentials,
      accounts: [
        { externalId: 'a1', currency: 'GBP' },
        { externalId: 'gone', currency: 'GBP' },
      ],
    });
    const first = await readAllHistory(starling, context);
    const flow = { kind: 'interest', amount: 321, instrument: null, note: null };
    expect(first.cashFlows).toEqual([
      { ...flow, ref: 'feed:i1', date: '2026-11-30' },
      { ...flow, ref: 'feed:i2', date: '2026-12-01' },
    ]);
    expect(first.bankPayments).toMatchObject([
      {
        ref: 'feed:shop',
        date: '2026-11-30',
        amount: -321,
        payee: 'Sample Shop',
        detail: 'SAMPLE SHOP 12',
        category: 'groceries',
      },
      { ref: 'feed:charged', amount: -321, payee: 'No name', detail: null, category: null },
      { ref: 'feed:i1', amount: 321 },
      { ref: 'feed:i2' },
    ]);
    const windows = () =>
      asked.filter((a) => a.path === feed).map((a) => a.query.get('minTransactionTimestamp'));
    expect(windows()).toEqual(['2025-06-01T09:00:00.000Z', '2026-06-01T09:00:00.000Z']);

    await readAllHistory(starling, { ...context, cursor: first.cursor });
    expect(windows().slice(2)).toEqual(['2026-11-21T12:00:00.000Z']);
    // An older version kept no payments, so its place in the history does not count.
    await readAllHistory(starling, { ...context, cursor: { readTo: { a1: 1 }, left: null } });
    expect(windows()[3]).toBe('2025-06-01T09:00:00.000Z');
  });
});

describe('Lunch Flow', () => {
  const HOST = 'lunchflow.app/api/v1';
  const account = (id: number, more: object = {}) => ({
    id,
    name: 'Current Account',
    institution_name: 'Made-up Bank',
    provider: 'gocardless',
    status: 'ACTIVE',
    ...more,
  });
  const balance = (amount: number, currency = 'GBP') => ({ balance: { amount, currency } });

  it('reads the balance of each bank account, and leaves brokers out', async () => {
    const { fetch, asked } = fakeInternet({
      [`${HOST}/accounts`]: () => ({
        accounts: [
          account(1),
          account(2, { name: 'Easy Saver', institution_name: null }),
          account(3, { name: 'Made-up Bank Cash ISA' }),
          account(4, { provider: 'snaptrade' }),
          account(5, { status: 'EXPIRED' }),
        ],
        total: 5,
      }),
      [`${HOST}/accounts/1/balance`]: () => balance(1234.56),
      [`${HOST}/accounts/2/balance`]: () => balance(10, 'EUR'),
      [`${HOST}/accounts/3/balance`]: () => balance(0),
    });
    const read = await lunchFlow.readNow(contextWith(fetch, { credentials }));
    expect(read).toMatchObject([
      {
        externalId: '1',
        name: 'Made-up Bank Current Account',
        institution: 'other',
        type: 'current',
        data: { currency: 'GBP', values: [{ date: TODAY, total: 123_456, cash: 123_456 }] },
      },
      { externalId: '2', name: 'Bank Easy Saver', type: 'savings', data: { currency: 'EUR' } },
      { externalId: '3', name: 'Made-up Bank Cash ISA', type: 'isa_cash' },
      { externalId: '5', problem: 'sign_in_again' },
    ]);
    expect(read).toHaveLength(4);
    expect(asked[0]?.headers.get('x-api-key')).toBe('made-up-token');
  });

  it('keeps the payments, and what a bank calls interest', async () => {
    const payment = (id: string | null, description: string, amount: number, more = {}) => ({
      id,
      amount,
      currency: 'GBP',
      date: '2026-12-01',
      merchant: '',
      description,
      isPending: false,
      ...more,
    });
    const { fetch, asked } = fakeInternet({
      [`${HOST}/accounts`]: () => ({ accounts: [account(1), account(2, { status: 'EXPIRED' })] }),
      [`${HOST}/accounts/1/transactions`]: () => ({
        transactions: [
          payment('t1', 'INTEREST PAID', 1.23),
          payment('t2', '', 2, { merchant: 'Gross interest to 30 Nov' }),
          payment('t3', 'Interest', -4),
          payment('t4', 'Interest charge refund', 4),
          payment('t5', 'Pinterest', 5),
          payment('t6', 'Interest', 6, { isPending: true }),
          payment('t7', 'Interest', 7, { currency: 'USD' }),
          payment(null, 'Interest', 8),
          payment(null, 'Interest', 8),
          payment('t9', 'Made-up Shop', -9),
        ],
      }),
    });
    const context = contextWith(fetch, {
      credentials,
      accounts: ['1', '2'].map((externalId) => ({ externalId, currency: 'GBP' })),
    });
    const { cashFlows, bankPayments, cursor } = await readAllHistory(lunchFlow, context);
    expect(cashFlows).toMatchObject([
      { ref: 'transaction:t1', kind: 'interest', date: '2026-12-01', amount: 123 },
      { ref: 'transaction:t2', amount: 200 },
      { ref: 'made:2026-12-01:800:Interest:1' },
      { ref: 'made:2026-12-01:800:Interest:2' },
    ]);
    expect(bankPayments).toHaveLength(8);
    expect(bankPayments.at(-1)).toEqual({
      ref: 'transaction:t9',
      date: '2026-12-01',
      amount: -900,
      payee: 'Made-up Shop',
      detail: null,
      category: null,
    });
    // An account that was signed out is read from its start once it is back.
    expect(cursor).toEqual({ paymentsTo: { '1': context.now.getTime() }, left: null });

    await readAllHistory(lunchFlow, { ...context, cursor });
    const asks = asked.filter((a) => a.path.endsWith('/transactions'));
    expect(asks.map((a) => a.query.get('from'))).toEqual([null, '2026-11-21']);
  });

  it('has nothing to do without accounts', async () => {
    const { fetch } = fakeInternet({ [`${HOST}/accounts`]: () => ({ accounts: [] }) });
    const { cashFlows } = await readAllHistory(
      lunchFlow,
      contextWith(fetch, { credentials, accounts: [] }),
    );
    expect(cashFlows).toEqual([]);
  });
});

it('reads each currency and jar at Wise', async () => {
  const worth = (value: number, currency: string) => ({
    totalWorth: { value, currency },
    currency,
  });
  const { fetch, asked } = fakeInternet({
    'api.wise.com/v2/profiles': () => [{ id: 7, type: 'PERSONAL' }],
    'api.wise.com/v4/profiles/7/balances': () => [
      { id: 1, type: 'STANDARD', name: null, visible: true, ...worth(310.86, 'EUR') },
      { id: 2, type: 'SAVINGS', name: 'Holiday', visible: true, ...worth(50, 'GBP') },
      { id: 3, type: 'STANDARD', name: null, visible: false, ...worth(0, 'USD') },
    ],
  });
  expect(await wise.readNow(contextWith(fetch, { credentials }))).toMatchObject([
    {
      externalId: '1',
      name: 'Wise EUR',
      institution: 'wise',
      type: 'current',
      data: { currency: 'EUR', values: [{ date: TODAY, total: 31_086, cash: 31_086 }] },
    },
    { externalId: '2', name: 'Wise Holiday', type: 'savings', data: { currency: 'GBP' } },
  ]);
  expect(asked[1]?.query.get('types')).toBe('STANDARD,SAVINGS');
});
