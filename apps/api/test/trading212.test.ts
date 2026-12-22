import { describe, expect, it } from 'vitest';
import { trading212 } from '../src/providers/trading212';
import { contextWith, fakeInternet, readAllHistory, type Asked } from './provider-support';

const HOST = 'live.trading212.com/api/v0/equity';
const FUND = {
  ticker: 'EXWDl_EQ',
  name: 'Example World ETF',
  isin: 'GB00EXAMPL12',
  currency: 'GBX',
};

const SUMMARY = {
  id: 1234567,
  currency: 'GBP',
  totalValue: 1500.5,
  cash: { availableToTrade: 90.5, inPies: 0, reservedForOrders: 10 },
  investments: { currentValue: 1400 },
};
const position = (quantity: number, ticker = FUND.ticker) => ({
  instrument: { ...FUND, ticker },
  quantity,
  walletImpact: { currency: 'GBP', currentValue: 700, totalCost: 600.25 },
});

describe('Trading 212 now', () => {
  it('reads the value, the cash and one line for each fund', async () => {
    const { fetch, asked } = fakeInternet({
      [`${HOST}/account/summary`]: () => SUMMARY,
      [`${HOST}/positions`]: () => [position(1.5), position(2, 'EXWDd_EQ')],
    });
    const [account] = await trading212.readNow(contextWith(fetch));
    expect(account).toMatchObject({
      externalId: '1234567',
      data: {
        currency: 'GBP',
        values: [{ date: '2026-12-21', total: 150_050, cash: 10_050 }],
        holdings: {
          items: [
            {
              instrument: { kind: 'etf', symbol: 'EXWD', isin: 'GB00EXAMPL12' },
              quantity: '3.5',
              cost: 120_050,
              value: 140_000,
            },
          ],
        },
      },
    });
    const basic = Buffer.from('made-up-key:bWFkZS11cA==').toString('base64');
    expect(asked[0]?.headers.get('authorization')).toBe(`Basic ${basic}`);
  });

  it('adds the cash when the total is of the investments only', async () => {
    const { fetch } = fakeInternet({
      [`${HOST}/account/summary`]: () => ({ ...SUMMARY, totalValue: 1400 }),
      [`${HOST}/positions`]: () => [],
    });
    const [account] = await trading212.readNow(contextWith(fetch));
    expect(account?.data.values).toEqual([{ date: '2026-12-21', total: 150_050, cash: 10_050 }]);
  });

  it.each([
    [401, 'key_refused'],
    [403, 'key_lacks_access'],
    [429, 'busy'],
    [503, 'unreachable'],
    [451, 'region_blocked'],
    [400, 'unexpected'],
  ])('names the problem of status %i', async (status, problem) => {
    const { fetch } = fakeInternet({
      [`${HOST}/account/summary`]: () => new Response('no', { status }),
    });
    await expect(trading212.readNow(contextWith(fetch))).rejects.toMatchObject({ problem });
  });
});

const order = (id: number, filledAt: string, more: object = {}) => ({
  order: { createdAt: filledAt, side: 'BUY', instrument: FUND, currency: 'GBP' },
  fill: {
    id,
    type: 'TRADE',
    filledAt,
    price: 8000,
    quantity: 2,
    walletImpact: {
      currency: 'GBP',
      netValue: 160.8,
      taxes: [{ currency: 'GBP', name: 'STAMP_DUTY', quantity: -0.8 }],
    },
    ...more,
  },
});
const transaction = (reference: string, type: string, amount: number) => ({
  reference,
  type,
  amount,
  currency: 'GBP',
  // Just after midnight in London, still the day before in UTC.
  dateTime: '2026-04-05T23:30:00Z',
});

function history(orders: (asked: Asked) => unknown) {
  return fakeInternet({
    [`${HOST}/history/orders`]: orders,
    [`${HOST}/history/transactions`]: () => ({
      items: [
        transaction('a', 'DEPOSIT', 500),
        transaction('b', 'WITHDRAW', -20),
        transaction('c', 'INTEREST_ON_FREE_CASH', 0.31),
        transaction('d', 'FEE', 1),
        transaction('e', 'SOMETHING_NEW', 1),
      ],
      nextPagePath: 'limit=50&cursor=null&time=null',
    }),
    [`${HOST}/history/dividends`]: () => ({
      items: [
        {
          reference: 'x',
          amount: 1.23,
          currency: 'GBP',
          paidOn: '2026-06-01T10:00:00Z',
          ticker: FUND.ticker,
          instrument: FUND,
        },
      ],
      nextPagePath: null,
    }),
  });
}

describe('Trading 212 history', () => {
  it('follows the pages and reads orders, payments and dividends', async () => {
    const { fetch, asked } = history(({ query }) =>
      query.get('cursor') === '77'
        ? { items: [order(1, '2026-01-05T10:00:00Z')], nextPagePath: null }
        : {
            items: [
              order(3, '2026-02-05T10:00:00Z', { type: 'STOCK_SPLIT' }),
              { order: order(0, '2026-02-04T10:00:00Z').order, fill: null },
              order(2, '2026-02-03T10:00:00Z', { quantity: -2 }),
            ],
            nextPagePath: 'https://elsewhere.example/steal?limit=50&cursor=77',
          },
    );
    const { orders, cashFlows } = await readAllHistory(trading212, contextWith(fetch));
    expect(orders.map((o) => o.ref)).toEqual(['fill:2', 'fill:1']);
    expect(orders[1]).toMatchObject({
      side: 'buy',
      quantity: '2',
      unitPrice: '80',
      priceCurrency: 'GBP',
      total: 16_080,
      fees: 80,
    });
    expect(cashFlows.map((f) => [f.ref, f.kind, f.date, f.amount])).toEqual([
      ['transaction:a', 'contribution', '2026-04-06', 50_000],
      ['transaction:b', 'withdrawal', '2026-04-06', -2_000],
      ['transaction:c', 'interest', '2026-04-06', 31],
      ['transaction:d', 'fee', '2026-04-06', -100],
      ['dividend:x', 'dividend', '2026-06-01', 123],
    ]);
    expect(asked.every((a) => a.path.startsWith(HOST))).toBe(true);
  });

  it('goes back one month only on the next read', async () => {
    let pages = 0;
    const endless = history(() => {
      pages += 1;
      const at = pages === 1 ? '2026-12-01T10:00:00Z' : '2026-10-01T10:00:00Z';
      return { items: [order(pages, at)], nextPagePath: `x?cursor=${pages}` };
    });
    const readTo = Date.parse('2026-12-20T12:00:00Z');
    const cursor = {
      readTo: { orders: readTo, transactions: readTo, dividends: readTo },
      walk: null,
    };
    await readAllHistory(trading212, contextWith(endless.fetch, { cursor }));
    expect(pages).toBe(2);
  });
});
