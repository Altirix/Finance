import { describe, expect, it } from 'vitest';
import { binance, binanceSignature } from '../src/providers/binance';
import { contextWith, fakeInternet, readAllHistory, type Asked } from './provider-support';

const API = 'api.binance.com';
const KRAKEN = 'api.kraken.com/0/public';
const ok = (result: unknown) => ({ error: [], result });
const refused = (code: number, status = 400) => Response.json({ code, msg: 'no' }, { status });

const READING = { ipRestrict: false, enableReading: true, enableWithdrawals: false };
const T = Date.parse('2026-11-02T12:00:00Z');

/** One dollar is 80p, at Kraken. Bitcoin is 60,000 dollars, at Binance. */
const base = {
  [`${KRAKEN}/AssetPairs`]: () =>
    ok({ USDTZGBP: { altname: 'USDTGBP', base: 'USDT', quote: 'ZGBP' } }),
  [`${KRAKEN}/Ticker`]: () => ok({ USDTZGBP: { c: ['0.8', '1'] } }),
  [`${KRAKEN}/Trades`]: ({ query }: Asked) =>
    ok({ USDTZGBP: [['0.8', '1', Number(query.get('since')) + 1]], last: '1' }),
  [`${API}/api/v3/ticker/price`]: () => [
    { symbol: 'BTCUSDT', price: '60000.00' },
    { symbol: 'LDOUSDT', price: '1.00' },
  ],
  [`${API}/api/v3/klines`]: ({ query }: Asked) => [[Number(query.get('startTime')), '60000.00']],
  [`${API}/sapi/v1/account/apiRestrictions`]: () => READING,
  [`${API}/api/v3/account`]: () => ({
    uid: 99,
    balances: [
      { asset: 'BTC', free: '0.01', locked: '0.01' },
      { asset: 'LDBTC', free: '0.5', locked: '0' },
      { asset: 'LDO', free: '10', locked: '0' },
      { asset: 'GBP', free: '5', locked: '0' },
    ],
  }),
  [`${API}/sapi/v1/simple-earn/flexible/position`]: () => ({
    rows: [{ asset: 'BTC', totalAmount: '0.5' }],
  }),
  [`${API}/sapi/v1/simple-earn/locked/position`]: () => ({ rows: [] }),
  [`${API}/sapi/v1/asset/get-funding-asset`]: () => [
    { asset: 'USDT', free: '100', locked: '0', freeze: '0' },
  ],
};

it('signs as Binance documents', () => {
  expect(
    binanceSignature(
      'NhqPtmdSJYdKjVHjA7PZj4Mge3R5YNiP1e3UZjInClVN65XAbvqqM6A7H5fATj0j',
      'symbol=LTCBTC&side=BUY&type=LIMIT&timeInForce=GTC&quantity=1&price=0.1&recvWindow=5000&timestamp=1499827319559',
    ),
  ).toBe('c8db56825ae71d6d79447849e617115f4a920fa2acdcab2b053c4b2838bd6b71');
});

describe('Binance now', () => {
  const read = (more: Record<string, (asked: Asked) => unknown> = {}) =>
    binance.readNow(contextWith(fakeInternet({ ...base, ...more }).fetch));
  const symbols = async (more = {}) =>
    (await read(more))[0]?.data.holdings?.items.map((h) => [
      h.instrument.symbol,
      h.quantity,
      h.value,
    ]);

  it('adds up spot, earn and funding, and counts earn once', async () => {
    const [account] = await read();
    expect(account?.externalId).toBe('99');
    expect(await symbols()).toEqual([
      ['BTC', '0.52', 2_496_000],
      ['LDO', '10', 800],
      ['USDT', '100', 8_000],
    ]);
    expect(account?.data.values).toEqual([{ date: '2026-12-21', total: 2_505_300, cash: 500 }]);
  });

  it('still knows the coins in earn when the account may not ask for it', async () => {
    const no = () => refused(-6001);
    expect(
      await symbols({
        [`${API}/sapi/v1/simple-earn/flexible/position`]: no,
        [`${API}/sapi/v1/simple-earn/locked/position`]: no,
      }),
    ).toContainEqual(['BTC', '0.52', 2_496_000]);
  });

  it.each([
    [{ ...READING, enableWithdrawals: true }, 'key_too_powerful'],
    [{ ...READING, enableSpotAndMarginTrading: true }, 'key_too_powerful'],
    [{ ...READING, permitsUniversalTransfer: true }, 'key_too_powerful'],
    [{ ...READING, enableReading: false }, 'key_lacks_access'],
  ])('refuses the rights %j', async (rights, problem) => {
    const reading = read({ [`${API}/sapi/v1/account/apiRestrictions`]: () => rights });
    await expect(reading).rejects.toMatchObject({ problem });
  });

  it.each([
    [() => refused(-2015, 401), 'key_refused'],
    [() => refused(-1003, 429), 'busy'],
    [() => new Response('', { status: 451 }), 'region_blocked'],
    [() => refused(-1021), 'unexpected'],
  ])('names the problem (%#)', async (answer, problem) => {
    const reading = read({ [`${API}/sapi/v1/account/apiRestrictions`]: answer });
    await expect(reading).rejects.toMatchObject({ problem });
  });
});

describe('Binance history', () => {
  const inWindow = (q: URLSearchParams, start = 'startTime', end = 'endTime') =>
    Number(q.get(start)) <= T && T <= Number(q.get(end));
  const trade = (id: number, more = {}) => ({
    id,
    price: '60000',
    qty: '0.01',
    quoteQty: '600',
    commission: '0.00001',
    commissionAsset: 'BTC',
    time: T,
    isBuyer: true,
    ...more,
  });
  const routes = {
    ...base,
    [`${API}/sapi/v1/capital/deposit/hisrec`]: ({ query }: Asked) =>
      inWindow(query)
        ? [
            { id: 'd1', coin: 'BTC', amount: '0.1', status: 1, insertTime: T },
            { id: 'd2', coin: 'BTC', amount: '0.1', status: 0, insertTime: T },
          ]
        : [],
    [`${API}/sapi/v1/capital/withdraw/history`]: ({ query }: Asked) =>
      inWindow(query)
        ? [
            {
              id: 'w1',
              coin: 'BTC',
              amount: '0.01',
              transactionFee: '0.001',
              status: 6,
              applyTime: '2026-11-02 12:00:00',
            },
          ]
        : [],
    [`${API}/sapi/v1/fiat/orders`]: () => refused(-9000),
    [`${API}/sapi/v1/fiat/payments`]: ({ query }: Asked) => ({
      data:
        query.get('transactionType') === '1'
          ? []
          : [
              {
                orderNo: 'p1',
                sourceAmount: '100',
                fiatCurrency: 'GBP',
                obtainAmount: '0.002',
                cryptoCurrency: 'BTC',
                status: 'Completed',
                paymentMethod: 'Credit Card',
                createTime: T,
              },
            ],
    }),
    [`${API}/sapi/v1/c2c/orderMatch/listUserOrderHistory`]: ({ query }: Asked) => ({
      data:
        query.get('tradeType') === 'SELL' && inWindow(query, 'startTimestamp', 'endTimestamp')
          ? [
              {
                orderNumber: 'c1',
                tradeType: 'SELL',
                asset: 'USDT',
                fiat: 'GBP',
                amount: '50',
                totalPrice: '41',
                orderStatus: 'COMPLETED',
                createTime: T,
              },
            ]
          : [],
    }),
    [`${API}/sapi/v1/convert/tradeFlow`]: ({ query }: Asked) => ({
      list: inWindow(query)
        ? [
            {
              orderId: 7,
              orderStatus: 'SUCCESS',
              fromAsset: 'USDT',
              fromAmount: '60',
              toAsset: 'BTC',
              toAmount: '0.001',
              createTime: T,
            },
          ]
        : [],
    }),
    [`${API}/api/v3/exchangeInfo`]: () => ({
      symbols: [
        { symbol: 'BTCUSDT', baseAsset: 'BTC', quoteAsset: 'USDT' },
        { symbol: 'XYZUSDT', baseAsset: 'XYZ', quoteAsset: 'USDT' },
        { symbol: 'XYZTRY', baseAsset: 'XYZ', quoteAsset: 'TRY' },
      ],
    }),
    [`${API}/api/v3/myTrades`]: ({ query }: Asked) =>
      query.get('symbol') === 'BTCUSDT' && Number(query.get('fromId')) <= 5
        ? [trade(5, { isBuyer: false, commission: '0.6', commissionAsset: 'USDT' })]
        : [],
  };

  it('reads every list, then only what is new', async () => {
    const { fetch, asked } = fakeInternet(routes);
    const first = await readAllHistory(binance, contextWith(fetch));
    expect(first.cashFlows.map((f) => [f.ref, f.kind, f.amount])).toEqual([
      ['deposit:d1', 'transfer_in', 480_000],
      ['withdrawal:w1', 'transfer_out', -48_000],
      ['withdrawal:w1:fee', 'fee', -4_800],
      ['payment:p1', 'contribution', 10_000],
      ['p2p:c1', 'withdrawal', -4_100],
    ]);
    expect(first.orders.map((o) => [o.ref, o.quantity, o.total])).toEqual([
      ['payment:p1', '0.002', 10_000],
      ['p2p:c1', '50', 4_100],
      ['convert:7:sell', '60', 4_800],
      ['convert:7:buy', '0.001', 4_800],
      ['trade:BTCUSDT:5:sell', '0.01', 48_000],
      ['trade:BTCUSDT:5:buy', '599.4', 48_000],
    ]);
    const pairs = () =>
      asked.filter((a) => a.path.endsWith('/myTrades')).map((a) => a.query.get('symbol'));
    expect(pairs()).toEqual(['BTCUSDT', 'XYZUSDT']);

    asked.length = 0;
    const second = await readAllHistory(binance, contextWith(fetch, { cursor: first.cursor }));
    expect(second.orders.filter((o) => o.ref.startsWith('trade:'))).toEqual([]);
    expect(pairs()).toEqual(['BTCUSDT']);
    expect(asked.length).toBeLessThan(15);
  });
});
