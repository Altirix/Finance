import { describe, expect, it } from 'vitest';
import { kraken, krakenSignature } from '../src/providers/kraken';
import { krakenAsset } from '../src/providers/kraken-market';
import { contextWith, fakeInternet, readAllHistory, type Asked } from './provider-support';

const PRIVATE = 'api.kraken.com/0/private';
const PUBLIC = 'api.kraken.com/0/public';
const ok = (result: unknown) => ({ error: [], result });

const PAIRS = {
  XXBTZGBP: { altname: 'XBTGBP', base: 'XXBT', quote: 'ZGBP' },
  DOTUSD: { altname: 'DOTUSD', base: 'DOT', quote: 'ZUSD' },
  ZGBPZUSD: { altname: 'GBPUSD', base: 'ZGBP', quote: 'ZUSD' },
};
const PRICES: Record<string, string> = { XBTGBP: '50000.0', DOTUSD: '5.0', GBPUSD: '1.25' };
const market = {
  [`${PUBLIC}/AssetPairs`]: () => ok(PAIRS),
  [`${PUBLIC}/Ticker`]: () =>
    ok(
      Object.fromEntries(
        Object.entries(PAIRS).map(([key, p]) => [key, { c: [PRICES[p.altname], '1'] }]),
      ),
    ),
  [`${PUBLIC}/Trades`]: ({ query }: Asked) => {
    const time = Number(query.get('since')) + 5;
    return ok({ ANY: [[PRICES[query.get('pair') ?? ''], '1', time, 'b', 'm', '', 1]], last: '1' });
  },
};
const VIEW_ONLY = ['query-funds', 'query-ledger'];

it('signs as Kraken documents', () => {
  expect(
    krakenSignature(
      'kQH5HW/8p1uGOVjbgWA7FunAmGO8lsSUXNsu3eow76sz84Q18fWxnyRzBHCd3pd5nE9qa99HAZtuZuj6F1huXg==',
      '/0/private/AddOrder',
      '1616492376594',
      'nonce=1616492376594&ordertype=limit&pair=XBTUSD&price=37500&type=buy&volume=1.25',
    ),
  ).toBe(
    '4/dpxb3iT4tp/ZCVEwSnEsLxx0bqyhLpdfOpc6fn7OR8+UClSV5n9E6aSS8MPtnRfp32bAb0nmbRn6H8ndwLUQ==',
  );
});

it.each([
  ['XXBT', 'BTC'],
  ['XBT.M', 'BTC'],
  ['DOT28.S', 'DOT'],
  ['ZGBP', 'GBP'],
  ['GBP.HOLD', 'GBP'],
  ['USDT.F', 'USDT'],
  ['ETH2.S', 'ETH'],
  ['TSLAx.T', 'TSLAx.T'],
])('knows %s as %s', (name, asset) => expect(krakenAsset(name)).toBe(asset));

describe('Kraken now', () => {
  const readWith = (permissions: string[], balances: object = {}) =>
    kraken.readNow(
      contextWith(
        fakeInternet({
          ...market,
          [`${PRIVATE}/GetApiKeyInfo`]: () => ok({ permissions, iban: 'AA00 MADE UP' }),
          [`${PRIVATE}/BalanceEx`]: () => ok(balances),
        }).fetch,
      ),
    );

  it('values coins in pounds and counts money as cash', async () => {
    const [account] = await readWith(VIEW_ONLY, {
      ZGBP: { balance: '100.0000' },
      ZUSD: { balance: '12.5' },
      XXBT: { balance: '0.0100000000' },
      'XBT.F': { balance: '0.0100000000' },
      'DOT28.S': { balance: '10' },
      NOPRICE: { balance: '3' },
      XETH: { balance: '0.0000000000' },
    });
    expect(account?.externalId).toBe('AA00 MADE UP');
    expect(account?.data.values).toEqual([{ date: '2026-12-21', total: 115_000, cash: 11_000 }]);
    const items = account?.data.holdings?.items ?? [];
    expect(items.map((h) => [h.instrument.symbol, h.quantity, h.value])).toEqual([
      ['BTC', '0.02', 100_000],
      ['DOT', '10', 4_000],
      ['NOPRICE', '3', null],
    ]);
  });

  it.each(['withdraw-funds', 'modify-trades', 'some-new-right'])(
    'refuses a key with %s before it reads anything',
    async (right) => {
      await expect(readWith([...VIEW_ONLY, right])).rejects.toMatchObject({
        problem: 'key_too_powerful',
      });
    },
  );

  it('asks for the ledger permission', async () => {
    await expect(readWith(['query-funds'])).rejects.toMatchObject({ problem: 'key_lacks_access' });
  });

  it.each([
    ['EAPI:Invalid key', 'key_refused'],
    ['EGeneral:Permission denied', 'key_lacks_access'],
    ['EAPI:Rate limit exceeded', 'busy'],
    ['EService:Unavailable', 'unreachable'],
    ['EGeneral:Internal error', 'unexpected'],
  ])('names the problem %s', async (error, problem) => {
    const { fetch } = fakeInternet({ [`${PRIVATE}/GetApiKeyInfo`]: () => ({ error: [error] }) });
    await expect(kraken.readNow(contextWith(fetch))).rejects.toMatchObject({ problem });
  });
});

interface Row {
  refid: string;
  time: number;
  type: string;
  subtype?: string;
  asset: string;
  amount: string;
  fee: string;
}
const T = Date.parse('2026-03-01T12:00:00Z') / 1000;
const row = (refid: string, type: string, asset: string, amount: string, more = {}): Row => ({
  refid,
  time: T,
  type,
  asset,
  amount,
  fee: '0',
  ...more,
});

/** Answers as Kraken does: newest first, 50 at a time, between `start` and `end`. */
function ledgerOf(rows: readonly Row[]) {
  const all = rows.map((r, i) => [`L${i}`, r] as const).sort((a, b) => b[1].time - a[1].time);
  return fakeInternet({
    ...market,
    [`${PRIVATE}/Ledgers`]: ({ body }) => {
      const [start, end] = [Number(body.get('start') ?? 0), Number(body.get('end'))];
      const page = all.filter(([, r]) => r.time > start && r.time <= end).slice(0, 50);
      return ok({ ledger: Object.fromEntries(page), count: null });
    },
  });
}

describe('Kraken history', () => {
  it('tells money, coins, trades and rewards apart', async () => {
    const { fetch } = ledgerOf([
      row('r1', 'deposit', 'ZGBP', '1000'),
      row('r2', 'trade', 'ZGBP', '-500', { fee: '2' }),
      row('r2', 'trade', 'XXBT', '0.01'),
      row('r3', 'withdrawal', 'XXBT', '-0.004', { fee: '0.0001' }),
      row('r4', 'transfer', 'DOT', '-5', { subtype: 'spottostaking' }),
      row('r5', 'earn', 'DOT', '1', { subtype: 'reward' }),
      row('r6', 'earn', 'DOT', '-4', { subtype: 'allocation' }),
      row('r7', 'spend', 'XXBT', '-0.001'),
      row('r7', 'receive', 'DOT', '12'),
      row('r8', 'deposit', 'NOPRICE', '4'),
    ]);
    const { orders, cashFlows } = await readAllHistory(kraken, contextWith(fetch));
    expect(orders).toMatchObject([
      {
        ref: 'trade:r2',
        side: 'buy',
        instrument: { symbol: 'BTC' },
        quantity: '0.01',
        unitPrice: '50000',
        total: 50_200,
        fees: 200,
      },
      { ref: 'trade:r7:sell', side: 'sell', quantity: '0.001', total: 5_000 },
      { ref: 'trade:r7:buy', side: 'buy', quantity: '12', total: 5_000 },
    ]);
    expect(cashFlows.map((f) => [f.kind, f.amount])).toEqual([
      ['contribution', 100_000],
      ['transfer_out', -20_000],
      ['fee', -500],
      ['interest', 400],
    ]);
  });

  it('keeps both sides of a trade that a page ends between', async () => {
    const rows = Array.from({ length: 130 }, (_, i) => [
      row(`t${i}`, 'trade', 'ZGBP', '-10', { time: T + i * 10 + 0.4 }),
      row(`t${i}`, 'trade', 'XXBT', '0.0002', { time: T + i * 10 + 0.4 }),
    ]).flat();
    // One more row at the top puts every page's end in the middle of a trade.
    rows.push(row('d', 'deposit', 'ZGBP', '1', { time: T + 5000 }));
    const { fetch, asked } = ledgerOf(rows);
    const { orders, cursor } = await readAllHistory(kraken, contextWith(fetch));
    expect(new Set(orders.map((o) => o.ref)).size).toBe(130);

    asked.length = 0;
    await readAllHistory(kraken, contextWith(fetch, { cursor }));
    expect(asked).toHaveLength(1);
  });
});
