import { describe, expect, it } from 'vitest';
import { trading212 } from '../src/providers/trading212';
import { cardPayments, NO_CARD } from '../src/providers/trading212-card';
import { ConnectorError } from '../src/providers/types';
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
    // The card's report has nothing in it.
    [`${HOST}/history/exports`]: ({ method }) =>
      method === 'POST'
        ? { reportId: 1 }
        : [{ reportId: 1, status: 'Finished', downloadLink: `https://${HOST}/report.csv` }],
    [`${HOST}/report.csv`]: () => new Response('Action,Time\n'),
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

const CSV = [
  'Action,Time,Notes,ID,Total,Currency (Total),Merchant name,Merchant category',
  'Deposit,2026-12-01 09:00:00,Bank transfer,d1,100.00,GBP,,',
  'Card debit,2026-12-20 23:30:00.123,,c1,-12.50,GBP,"Example Grocer, Leeds",5411',
  'Card debit,2026-06-20 23:30:00,,,3.20,GBP,Example Café,EATING OUT',
  'Card debit,2026-06-20 23:30:00,,,0.00,GBP,Example Café,',
  'Card debit,2026-06-21 10:00:00,,c2,-5.00,EUR,Elsewhere,',
  'Spending cashback,2026-12-21 08:00:00,,c3,0.19,GBP,,',
].join('\n');

/** An Invest account whose reports are made at the second look. */
function invest(more: Record<string, (asked: Asked) => unknown> = {}, csv = CSV) {
  const base = history(() => ({ items: [], nextPagePath: null }));
  let made = 0;
  let looks = 0;
  const reports = ({ method }: Asked) => {
    if (method === 'POST') {
      looks = 0;
      made += 1;
      return { reportId: made };
    }
    looks += 1;
    return looks === 1
      ? [{ reportId: made, status: 'Processing', downloadLink: null }]
      : [{ reportId: made, status: 'Finished', downloadLink: `https://files.example/${made}.csv` }];
  };
  const own = fakeInternet({
    [`${HOST}/history/exports`]: reports,
    'files.example/1.csv': () => new Response('Action,Time\n'),
    'files.example/2.csv': () => new Response('Action,Time\n'),
    'files.example/3.csv': () => new Response('Action,Time\n'),
    'files.example/4.csv': () => new Response(csv),
    ...more,
  });
  const fetch = ((url: string, init?: RequestInit) =>
    /history\/(orders|transactions|dividends)/.test(url)
      ? base.fetch(url, init)
      : own.fetch(url, init)) as typeof globalThis.fetch;
  return { fetch, asked: own.asked };
}
const later = (hours: number) => new Date(Date.parse('2026-12-21T12:00:00Z') + hours * 3_600_000);

describe('Trading 212 card', () => {
  it('reads what the card paid from the reports, a year at a time', async () => {
    const { fetch, asked } = invest();
    const { bankPayments, cashFlows } = await readAllHistory(trading212, contextWith(fetch));
    expect(bankPayments).toEqual([
      {
        ref: 'card:c1',
        date: '2026-12-20',
        amount: -1250,
        payee: 'Example Grocer, Leeds',
        detail: 'Card debit',
        category: 'groceries',
      },
      {
        ref: 'made:2026-06-21:-320:2026-06-20 23:30:00 Example Café:1',
        date: '2026-06-21',
        amount: -320,
        payee: 'Example Café',
        detail: 'Card debit',
        category: 'eating_out',
      },
      {
        ref: 'card:c3',
        date: '2026-12-21',
        amount: 19,
        payee: 'Spending cashback',
        detail: null,
        category: null,
      },
    ]);
    // They stay out of the cash flows: Trading 212 lists the same money as a withdrawal.
    expect(cashFlows).toHaveLength(5);

    const wanted = asked.filter((a) => a.method === 'POST').map((a) => a.json);
    expect(wanted.map((w) => [w.timeFrom, w.timeTo])).toEqual([
      ['2024-01-01T00:00:00Z', '2024-12-31T00:00:00Z'],
      ['2024-12-01T00:00:00Z', '2025-12-01T00:00:00Z'],
      ['2025-11-01T00:00:00Z', '2026-11-01T00:00:00Z'],
      ['2026-10-02T00:00:00Z', '2026-12-21T12:00:00Z'],
    ]);
    const downloads = asked.filter((a) => a.path.startsWith('files.example'));
    expect(downloads.some((a) => a.headers.has('authorization'))).toBe(false);
  });

  it('asks again half a day later, not sooner', async () => {
    const first = invest();
    const { cursor } = await readAllHistory(trading212, contextWith(first.fetch));
    const soon = invest();
    await readAllHistory(trading212, contextWith(soon.fetch, { cursor, now: later(2) }));
    expect(soon.asked).toEqual([]);
    const next = invest();
    await readAllHistory(trading212, contextWith(next.fetch, { cursor, now: later(12) }));
    expect(next.asked.filter((a) => a.method === 'POST')).toHaveLength(1);
  });

  it('asks for no report when no money left the account', async () => {
    const { fetch } = fakeInternet(
      Object.fromEntries(
        ['orders', 'transactions', 'dividends'].map((feed) => [
          `${HOST}/history/${feed}`,
          () => ({ items: [], nextPagePath: null }),
        ]),
      ),
    );
    const { bankPayments } = await readAllHistory(trading212, contextWith(fetch));
    expect(bankPayments).toEqual([]);
  });

  it.each([
    ['a report that failed', { reportId: 1, status: 'Failed' }],
    ['a report never made', { reportId: 9, status: 'Queued' }],
    [
      'a link that is not safe',
      { reportId: 1, status: 'Finished', downloadLink: 'http://a.example' },
    ],
    [
      'a report that is gone',
      { reportId: 1, status: 'Finished', downloadLink: 'https://a.example/x' },
    ],
  ])('names the problem of %s', async (_, report) => {
    const { fetch } = invest({
      [`${HOST}/history/exports`]: ({ method }) => (method === 'POST' ? { reportId: 1 } : [report]),
      'a.example/x': () => new Response('gone', { status: 404 }),
    });
    await expect(readAllHistory(trading212, contextWith(fetch))).rejects.toMatchObject({
      problem: 'unexpected',
    });
  });

  it.each([
    ['a row with no time', 'Action,Time,Total\nCard debit,yesterday,-1.00'],
    ['a row with no amount', 'Action,Time,Total\nCard debit,2026-06-20 23:30:00,'],
    ['a file that is no CSV', 'Action,"Time'],
  ])('does not guess: %s', (_, csv) => {
    expect(() => cardPayments(csv, 'GBP')).toThrow(ConnectorError);
  });

  it('reads the other lists again after a card read that failed', async () => {
    const card = { ...NO_CARD, used: true, going: true, startedAt: later(-4).getTime() };
    const { fetch, asked } = invest();
    const { cashFlows } = await readAllHistory(
      trading212,
      contextWith(fetch, { cursor: { readTo: {}, walk: null, card } }),
    );
    expect(cashFlows).toHaveLength(5);
    expect(asked).toEqual([]);
  });
});
