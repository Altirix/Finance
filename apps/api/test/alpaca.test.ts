import { describe, expect, it } from 'vitest';
import { alpaca } from '../src/providers/alpaca';
import {
  contextWith,
  fakeInternet,
  POUND_PRICES,
  readAllHistory,
  type Asked,
} from './provider-support';

const HOST = 'api.alpaca.markets/v2';
const ACCOUNT = { id: 'made-up-id', currency: 'USD', cash: '125', equity: '1250.00' };
const position = (symbol: string, more: object = {}) => ({
  symbol,
  asset_class: 'us_equity',
  side: 'long',
  qty: '5',
  market_value: '250',
  ...more,
});

describe('Alpaca now', () => {
  it('reads the account in pounds', async () => {
    const { fetch, asked } = fakeInternet({
      ...POUND_PRICES,
      [`${HOST}/account`]: () => ACCOUNT,
      [`${HOST}/positions`]: () => [
        position('MADE'),
        position('BTCUSD', { asset_class: 'crypto', market_value: null }),
        position('MADE261218C00150000', { asset_class: 'us_option' }),
        position('SHRT', { side: 'short' }),
      ],
    });
    const [read] = await alpaca.readNow(contextWith(fetch));
    expect(asked[0]?.headers.get('APCA-API-KEY-ID')).toBe('made-up-key');
    expect(read).toMatchObject({
      externalId: 'made-up-id',
      institution: 'alpaca',
      data: { currency: 'GBP', values: [{ date: '2026-12-21', total: 100_000, cash: 10_000 }] },
    });
    expect(read?.data.holdings?.items).toMatchObject([
      { instrument: { kind: 'share', symbol: 'MADE' }, quantity: '5', cost: null, value: 20_000 },
      { instrument: { kind: 'crypto', symbol: 'BTC' }, value: null },
    ]);
  });

  it('gives no value in a currency without a price', async () => {
    const { fetch } = fakeInternet({
      ...POUND_PRICES,
      [`${HOST}/account`]: () => ({ ...ACCOUNT, currency: 'XTS' }),
      [`${HOST}/positions`]: () => [],
    });
    const [read] = await alpaca.readNow(contextWith(fetch));
    expect(read?.data.values).toBeUndefined();
  });

  it.each([
    [401, 'key_refused'],
    [403, 'key_lacks_access'],
    [404, 'unexpected'],
  ])('names what status %i means', async (status, problem) => {
    const { fetch } = fakeInternet({ [`${HOST}/account`]: () => Response.json({}, { status }) });
    await expect(alpaca.readNow(contextWith(fetch))).rejects.toMatchObject({ problem });
  });
});

describe('Alpaca history', () => {
  const fill = (id: string, more: object = {}) => ({
    id,
    activity_type: 'FILL',
    symbol: 'MADE',
    side: 'buy',
    qty: '2',
    price: '80',
    transaction_time: '2026-07-01T15:00:00.123Z',
    ...more,
  });
  const other = (activity_type: string, net_amount: string, more: object = {}) => ({
    id: `${activity_type}${net_amount}`,
    activity_type,
    date: '2026-07-01',
    net_amount,
    status: 'executed',
    ...more,
  });
  function open(items: object[]) {
    const internet = fakeInternet({
      ...POUND_PRICES,
      [`${HOST}/account/activities`]: ({ query }: Asked) => {
        const token = query.get('page_token');
        const from = token === null ? 0 : items.findIndex((i) => 'id' in i && i.id === token) + 1;
        return items.slice(from, from + 100);
      },
    });
    const read = (cursor: unknown = null) =>
      readAllHistory(alpaca, contextWith(internet.fetch, { cursor }));
    return { ...internet, read };
  }

  it('reads orders at the dollar rate of their moment', async () => {
    const { orders, cashFlows } = await open([
      fill('1'),
      fill('2', { side: 'sell_short', symbol: 'BTC/USD' }),
      fill('3', { symbol: 'MADE261218C00150000' }),
      fill('4', { qty: null }),
    ]).read();
    expect(cashFlows).toEqual([]);
    expect(orders).toMatchObject([
      {
        ref: '1',
        side: 'buy',
        quantity: '2',
        unitPrice: '80',
        priceCurrency: 'USD',
        total: 10_000,
      },
      { ref: '2', side: 'sell', instrument: { kind: 'crypto', symbol: 'BTC' } },
    ]);
  });

  it('reads payments, and leaves out what moves no money', async () => {
    const { cashFlows } = await open([
      other('CSD', '160'),
      other('CSW', '-16'),
      other('JNLC', '-16'),
      other('ACATC', '16'),
      other('DIV', '1.6', { symbol: 'MADE', date: '2026-07-01T00:00:00Z' }),
      other('DIVNRA', '-1.6', { symbol: 'BTC/USD' }),
      other('INT', '3.2'),
      other('FEE', '-1.6'),
      other('SSP', '0'),
      other('DIV', '0'),
      other('CSD', '5', { status: 'canceled' }),
      other('CSD', '5', { currency: 'XTS' }),
      other('CSD', '6', { date: null }),
    ]).read();
    expect(cashFlows.map((f) => [f.kind, f.amount])).toEqual([
      ['contribution', 10_000],
      ['withdrawal', -1000],
      ['transfer_out', -1000],
      ['transfer_in', 1000],
      ['dividend', 100],
      ['tax', -100],
      ['interest', 200],
      ['fee', -100],
    ]);
    expect(cashFlows[4]).toMatchObject({ date: '2026-07-01', instrument: { symbol: 'MADE' } });
  });

  it('reads page by page, and later only what is new', async () => {
    const { read, asked } = open(Array.from({ length: 150 }, (_, n) => fill(String(n))));
    const { orders, cursor } = await read();
    expect(orders).toHaveLength(150);
    const asks = () => asked.filter((a) => a.path.endsWith('/activities')).map((a) => a.query);
    expect(asks().map((q) => [q.get('page_token'), q.get('after')])).toEqual([
      [null, null],
      ['99', null],
    ]);
    await read(cursor);
    expect(asks()[2]?.get('after')).toBe('2026-11-21');
  });
});
