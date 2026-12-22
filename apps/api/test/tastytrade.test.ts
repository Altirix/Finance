import { describe, expect, it } from 'vitest';
import { tastytrade } from '../src/providers/tastytrade';
import {
  contextWith,
  fakeInternet,
  POUND_PRICES,
  readAllHistory,
  type Asked,
} from './provider-support';

const HOST = 'api.tastyworks.com';
const credentials = { secret: 'made up', refreshToken: 'also made up' };
const accountOf = (number: string, more: object = {}) => ({
  account: { 'account-number': number, 'is-closed': false, ...more },
  'authority-level': 'owner',
});
const position = (symbol: string, more: object = {}) => ({
  symbol,
  'instrument-type': 'Equity',
  quantity: '5',
  'quantity-direction': 'Long',
  'mark-price': '50',
  'close-price': '49',
  ...more,
});
const signIn = { [`${HOST}/oauth/token`]: () => ({ access_token: 'pass', expires_in: 900 }) };

describe('tastytrade now', () => {
  it('reads every open account in pounds, with a pass that can only read', async () => {
    let sent = '';
    const internet = fakeInternet({
      ...POUND_PRICES,
      ...signIn,
      [`${HOST}/customers/me/accounts`]: () => ({
        data: {
          items: [
            accountOf('5WX00001', { nickname: 'Main' }),
            accountOf('5WX00002', { 'is-closed': true }),
          ],
        },
      }),
      [`${HOST}/accounts/5WX00001/balances`]: () => ({
        data: { 'cash-balance': '125', 'net-liquidating-value': '1250.0', currency: 'USD' },
      }),
      [`${HOST}/accounts/5WX00001/positions`]: () => ({
        data: {
          items: [
            position('MADE'),
            position('BTC/USD', { 'instrument-type': 'Cryptocurrency', 'mark-price': null }),
            position('NONE', { 'mark-price': null, 'close-price': null }),
            position('MADE  261218C00150000', { 'instrument-type': 'Equity Option' }),
            position('SHRT', { 'quantity-direction': 'Short' }),
          ],
        },
      }),
    });
    const fetch = ((url: string, init: RequestInit) => {
      if (init.method === 'POST') sent = init.body as string;
      return internet.fetch(url, init);
    }) as typeof globalThis.fetch;
    const read = await tastytrade.readNow(contextWith(fetch, { credentials }));
    expect(JSON.parse(sent)).toEqual({
      grant_type: 'refresh_token',
      refresh_token: 'also made up',
      client_secret: 'made up',
      scope: 'read',
    });
    expect(internet.asked[1]?.headers.get('authorization')).toBe('Bearer pass');
    expect(read).toHaveLength(1);
    expect(read[0]).toMatchObject({
      externalId: '5WX00001',
      name: 'tastytrade Main',
      data: { currency: 'GBP', values: [{ date: '2026-12-21', total: 100_000, cash: 10_000 }] },
    });
    expect(read[0]?.data.holdings?.items).toMatchObject([
      { instrument: { kind: 'share', symbol: 'MADE' }, quantity: '5', cost: null, value: 20_000 },
      { instrument: { kind: 'crypto', symbol: 'BTC' }, value: 19_600 },
      { instrument: { symbol: 'NONE' }, value: null },
    ]);
  });

  it.each([
    [400, 200, 'key_refused'],
    [200, 401, 'key_refused'],
    [200, 403, 'key_lacks_access'],
    [404, 200, 'unexpected'],
  ])('names what statuses %i and %i mean', async (first, second, problem) => {
    const { fetch } = fakeInternet({
      [`${HOST}/oauth/token`]: () => Response.json({ access_token: 'pass' }, { status: first }),
      [`${HOST}/customers/me/accounts`]: () => Response.json({}, { status: second }),
    });
    await expect(tastytrade.readNow(contextWith(fetch, { credentials }))).rejects.toMatchObject({
      problem,
    });
  });
});

describe('tastytrade history', () => {
  const item = (id: number, type: string, subType: string, more: object = {}) => ({
    id,
    'transaction-type': type,
    'transaction-sub-type': subType,
    'executed-at': '2026-07-01T15:00:00.000+00:00',
    'net-value': '160',
    'net-value-effect': 'Credit',
    currency: 'USD',
    ...more,
  });
  const trade = (id: number, more: object = {}) =>
    item(id, 'Trade', 'Buy to Open', {
      action: 'Buy to Open',
      'instrument-type': 'Equity',
      symbol: 'MADE',
      quantity: '2',
      price: '79',
      commission: '1.0',
      'clearing-fees': '0.6',
      'net-value-effect': 'Debit',
      ...more,
    });
  function open(pages: object[][]) {
    const internet = fakeInternet({
      ...POUND_PRICES,
      ...signIn,
      [`${HOST}/accounts/5WX00001/transactions`]: ({ query }: Asked) => ({
        data: { items: pages[Number(query.get('page-offset'))] ?? [] },
        pagination: { 'total-pages': pages.length },
      }),
    });
    const read = (cursor: unknown = null) =>
      readAllHistory(
        tastytrade,
        contextWith(internet.fetch, {
          credentials,
          cursor,
          accounts: [{ externalId: '5WX00001', currency: 'GBP' }],
        }),
      );
    return { ...internet, read };
  }

  it('reads orders at the dollar rate of their moment', async () => {
    const { orders, cashFlows } = await open([
      [
        trade(1),
        trade(2, { action: 'Sell to Close' }),
        trade(3, { 'instrument-type': 'Equity Option' }),
        trade(4, { quantity: null }),
        // Shares bought with a dividend, and shares that came from an option.
        trade(5, { 'transaction-type': 'Receive Deliver', 'transaction-sub-type': 'Dividend' }),
        trade(6, { 'transaction-type': 'Receive Deliver', 'transaction-sub-type': 'Exercise' }),
        trade(7, { currency: 'XTS' }),
      ],
    ]).read();
    expect(cashFlows).toEqual([]);
    expect(orders).toMatchObject([
      { ref: '1', side: 'buy', quantity: '2', unitPrice: '79', total: 10_000, fees: 100 },
      { ref: '2', side: 'sell' },
      { ref: '5', side: 'buy' },
    ]);
  });

  it('reads payments', async () => {
    const out = { 'net-value-effect': 'Debit' };
    const { cashFlows } = await open([
      [
        item(1, 'Money Movement', 'Deposit'),
        item(2, 'Money Movement', 'Withdrawal', out),
        item(3, 'Money Movement', 'Dividend', { symbol: 'MADE', 'instrument-type': 'Equity' }),
        item(4, 'Money Movement', 'Dividend', out),
        item(5, 'Money Movement', 'Debit Interest', out),
        item(6, 'Money Movement', 'Fee', out),
        item(7, 'Money Movement', 'Transfer'),
        item(8, 'Money Movement', 'Transfer', out),
        item(9, 'Money Movement', 'Something New'),
        item(10, 'Money Movement', 'Deposit', { 'net-value': '0' }),
      ],
    ]).read();
    expect(cashFlows.map((f) => [f.kind, f.amount])).toEqual([
      ['contribution', 10_000],
      ['withdrawal', -10_000],
      ['dividend', 10_000],
      ['tax', -10_000],
      ['interest', -10_000],
      ['fee', -10_000],
      ['transfer_in', 10_000],
      ['transfer_out', -10_000],
    ]);
    expect(cashFlows[2]?.instrument?.symbol).toBe('MADE');
  });

  it('reads page by page, and later only what is new', async () => {
    const { read, asked } = open([[trade(1)], [trade(2)]]);
    const { orders, cursor } = await read();
    expect(orders.map((o) => o.ref)).toEqual(['1', '2']);
    await read(cursor);
    const asks = asked.filter((a) => a.path.endsWith('/transactions')).map((a) => a.query);
    expect(asks.map((q) => [q.get('page-offset'), q.get('start-date')])).toEqual([
      ['0', null],
      ['1', null],
      ['0', '2026-11-21'],
      ['1', '2026-11-21'],
    ]);
  });
});
