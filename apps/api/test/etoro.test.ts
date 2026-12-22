import { describe, expect, it } from 'vitest';
import { etoro } from '../src/providers/etoro';
import { contextWith, fakeInternet, POUND_PRICES } from './provider-support';

const HOST = 'public-api.etoro.com/api/v1';
const credentials = { apiKey: 'made up', userKey: 'also made up' };
const position = (instrumentID: number, more: object = {}) => ({
  instrumentID,
  isBuy: true,
  settlementTypeID: 1,
  units: 2,
  amount: 100,
  unrealizedPnL: { pnL: 25.5 },
  ...more,
});
const routes = (positions: object[], mirrors: object[] | null = null, currency = 'USD') => ({
  ...POUND_PRICES,
  [`${HOST}/me`]: () => ({ realCid: 42 }),
  [`${HOST}/trading/info/aggregate-portfolio`]: () => ({
    accountCurrency: currency,
    accountTotals: { accountTotalValue: 1250, accountAvailableCash: 100, accountFrozenCash: 25 },
  }),
  [`${HOST}/trading/info/real/pnl`]: () => ({ clientPortfolio: { positions, mirrors } }),
  [`${HOST}/market-data/instrument-types`]: () => ({
    instrumentTypes: [
      { instrumentTypeID: 5, instrumentTypeDescription: 'Stocks' },
      { instrumentTypeID: 6, instrumentTypeDescription: 'ETF' },
      { instrumentTypeID: 10, instrumentTypeDescription: 'Crypto Currencies' },
      { instrumentTypeID: 2, instrumentTypeDescription: 'Commodities' },
    ],
  }),
  [`${HOST}/market-data/instruments`]: () => ({
    instrumentDisplayDatas: [
      [1, 5],
      [2, 6],
      [3, 10],
      [4, 2],
      [5, 99],
    ].map(([instrumentID, instrumentTypeID]) => ({
      instrumentID,
      instrumentTypeID,
      instrumentDisplayName: `Made up ${instrumentID}`,
      symbolFull: `MADE${instrumentID}`,
    })),
  }),
});
const read = (...args: Parameters<typeof routes>) => {
  const internet = fakeInternet(routes(...args));
  const accounts = etoro.readNow(contextWith(internet.fetch, { credentials }));
  return { ...internet, accounts };
};

describe('eToro', () => {
  it('reads the value and what is really owned, copied people included', async () => {
    const { accounts, asked } = read(
      [
        position(1),
        position(2),
        position(3),
        position(4),
        position(5),
        position(6, { unrealizedPnL: null }),
        position(7, { settlementTypeID: 0 }),
        position(8, { isBuy: false }),
        position(9, { units: 0 }),
      ],
      [{ positions: [position(1)] }, { positions: null }],
    );
    const [account] = await accounts;
    expect(account).toMatchObject({
      externalId: '42',
      institution: 'etoro',
      data: { currency: 'GBP', values: [{ date: '2026-12-21', total: 100_000, cash: 10_000 }] },
    });
    expect(
      account?.data.holdings?.items.map((h) => [
        h.instrument.name,
        h.instrument.kind,
        h.quantity,
        h.value,
      ]),
    ).toEqual([
      ['Made up 1', 'share', '4', 20_080],
      ['Made up 2', 'etf', '2', 10_040],
      ['Made up 3', 'crypto', '2', 10_040],
      ['Made up 4', 'other', '2', 10_040],
      ['Made up 5', 'other', '2', 10_040],
      ['Unnamed holding', 'other', '2', null],
    ]);
    const ids = asked.find((a) => a.path.endsWith('/instruments'))?.query.get('instrumentIds');
    expect(ids).toBe('1,2,3,4,5,6');
    expect(asked[0]?.headers.get('x-user-key')).toBe('also made up');
    expect(asked[0]?.headers.get('x-request-id')).not.toBe(asked[1]?.headers.get('x-request-id'));
  });

  it('reads an account in pounds that holds nothing', async () => {
    const { accounts, asked } = read([], null, 'GBP');
    expect((await accounts)[0]?.data).toMatchObject({
      values: [{ total: 125_000, cash: 12_500 }],
      holdings: { items: [] },
    });
    expect(asked.some((a) => a.path.includes('market-data'))).toBe(false);
  });

  it('gives no value in a currency without a price', async () => {
    expect((await read([], null, 'XTS').accounts)[0]?.data.values).toBeUndefined();
  });

  it.each([
    [401, 'key_refused'],
    [403, 'key_lacks_access'],
    [404, 'unexpected'],
  ])('names what status %i means', async (status, problem) => {
    const { fetch } = fakeInternet({ [`${HOST}/me`]: () => Response.json({}, { status }) });
    await expect(etoro.readNow(contextWith(fetch, { credentials }))).rejects.toMatchObject({
      problem,
    });
  });
});
