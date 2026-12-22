import { describe, expect, it } from 'vitest';
import { bitpanda } from '../src/providers/bitpanda';
import { contextWith, fakeInternet, readAllHistory, type Asked } from './provider-support';

const API = 'api.public.bitpanda.com/v1';
const KRAKEN = 'api.kraken.com/0/public';
const NOW = new Date('2026-12-21T12:00:00Z');

const CURRENCIES = [
  { id: 'c-eur', symbol: 'EUR', name: 'Euro' },
  { id: 'c-gbp', symbol: 'GBP', name: 'Pound' },
];
const ASSETS = [
  { id: 'a-btc', name: 'Bitcoin', symbol: 'BTC', isin: '', type: 'cryptocoin', group: 'coin' },
  { id: 'a-best', name: 'Best', symbol: 'BEST', isin: null, type: 'cryptocoin', group: 'token' },
  { id: 'a-gold', name: 'Gold', symbol: 'XAU', isin: null, type: 'commodity', group: 'metal' },
  {
    id: 'a-abc',
    name: 'Made-up plc',
    symbol: 'ABC',
    isin: 'GB00MADEUP01',
    type: 'equity_security',
    group: 'stock',
  },
  { id: 'a-etf', name: 'World ETF', symbol: 'WLD', isin: 'IE00MADEUP02', type: 'etf' },
];

let count = 0;
type Leg = Record<string, unknown>;
const leg = (flow: 'INCOMING' | 'OUTGOING', what: string, value: string, more: Leg = {}): Leg => ({
  transaction_id: `t${(count += 1)}`,
  status: 'BOOKED_BALANCE_CHANGED',
  ...(what.startsWith('c-') ? { currency_id: what } : { asset_id: what }),
  asset_amount: { value },
  fee_amount: { value: '0' },
  flow,
  credited_at: '2026-12-01T12:00:00.000Z',
  ...more,
});
const operation = (type: string, ...transactions: Leg[]) => ({
  operation_id: `o${(count += 1)}`,
  operation_type: type,
  transactions,
});
const trade = (id: string) => ({ trade: { trade_id: id } });

function internet(operations: object[] = [], more: Record<string, () => unknown> = {}, size = 100) {
  return fakeInternet({
    [`${API}/api-keys/current`]: () => ({ data: { scopes: ['balance', 'transaction'] } }),
    [`${API}/currencies`]: () => ({ data: CURRENCIES }),
    [`${API}/assets`]: ({ query }: Asked) => ({
      data: ASSETS.filter((a) => query.get('id')?.split(',').includes(a.id)),
    }),
    [`${API}/portfolio`]: ({ query }: Asked) => {
      const inPounds = query.get('equivalent_currency_id') === 'c-gbp';
      const worth = (value: string) => ({ value: inPounds ? value : '0' });
      return {
        data: [
          { asset_id: 'a-btc', balance: { value: '0.5' }, currency_balance: worth('20000') },
          { asset_id: 'a-abc', balance: { value: '3' }, currency_balance: worth('30.5') },
          { asset_id: 'a-etf', balance: { value: '2' }, currency_balance: worth('100') },
          { asset_id: 'a-gold', balance: { value: '1' }, currency_balance: worth('90') },
          { asset_id: 'a-best', balance: { value: '0' }, currency_balance: worth('0') },
          { currency_id: 'c-eur', balance: { value: '10' }, currency_balance: worth('8') },
        ],
      };
    },
    [`${API}/operations`]: ({ query }: Asked) => {
      const start = Number(query.get('cursor') ?? 0);
      const next = start + size;
      const some = operations.slice(start, next);
      return { data: some, next_cursor: String(next), has_next_page: next < operations.length };
    },
    [`${KRAKEN}/AssetPairs`]: () => ({
      error: [],
      result: {
        XXBTZGBP: { altname: 'XBTGBP', base: 'XXBT', quote: 'ZGBP' },
        ZEURZGBP: { altname: 'EURGBP', base: 'ZEUR', quote: 'ZGBP' },
        BESTGBP: { altname: 'BESTGBP', base: 'BEST', quote: 'ZGBP' },
      },
    }),
    [`${KRAKEN}/Trades`]: ({ query }: Asked) => {
      const price = { XBTGBP: '40000', EURGBP: '0.8', BESTGBP: '0.2' }[query.get('pair') ?? ''];
      const result = { pair: [[price, '1', Number(query.get('since')) + 1]], last: '1' };
      return { error: [], result };
    },
    ...more,
  });
}
const contextFor = (net: ReturnType<typeof internet>) => contextWith(net.fetch, { now: NOW });

describe('Bitpanda', () => {
  it('reads coins, shares, funds, metals and cash in pounds', async () => {
    const net = internet();
    const [account] = await bitpanda.readNow(contextFor(net));
    expect(account?.data.values).toEqual([{ date: '2026-12-21', total: 2_022_850, cash: 800 }]);
    expect(
      account?.data.holdings?.items.map(({ instrument: i, value }) => [i.kind, i.isin, value]),
    ).toEqual([
      ['crypto', null, 2_000_000],
      ['share', 'GB00MADEUP01', 3_050],
      ['etf', 'IE00MADEUP02', 10_000],
      ['other', null, 9_000],
    ]);
    expect(net.asked[0]?.headers.get('x-api-key')).toBe('made-up-key');
  });

  it.each([
    [['balance', 'transaction', 'trading-write'], 'key_too_powerful'],
    [['balance'], 'key_lacks_access'],
  ])('refuses a key with %j', async (scopes, problem) => {
    const net = internet([], { [`${API}/api-keys/current`]: () => ({ data: { scopes } }) });
    await expect(bitpanda.readNow(contextFor(net))).rejects.toMatchObject({ problem });
  });

  it.each([
    [401, 'key_refused'],
    [403, 'key_lacks_access'],
    [400, 'unexpected'],
  ])('names a problem from status %i', async (status, problem) => {
    const answer = () => Response.json({}, { status });
    const net = internet([], { [`${API}/api-keys/current`]: answer });
    await expect(bitpanda.readNow(contextFor(net))).rejects.toMatchObject({ problem });
  });

  it('says so when it cannot name what is held, or lists no pounds', async () => {
    for (const path of ['assets', 'currencies']) {
      const net = internet([], { [`${API}/${path}`]: () => ({ data: [] }) });
      await expect(bitpanda.readNow(contextFor(net))).rejects.toMatchObject({
        problem: 'unexpected',
      });
    }
  });

  it('tells trades, payments, rewards and fees apart', async () => {
    const net = internet([
      operation(
        'trading_premium',
        leg('OUTGOING', 'a-best', '0', { fee_amount: { value: '10' }, ...trade('x1') }),
      ),
      operation(
        'buy',
        leg('OUTGOING', 'c-eur', '500', trade('x1')),
        leg('INCOMING', 'a-btc', '0.01', trade('x1')),
      ),
      operation(
        'swap',
        leg('OUTGOING', 'a-btc', '0.001', trade('x2')),
        leg('INCOMING', 'c-gbp', '40', trade('x2')),
        leg('OUTGOING', 'c-gbp', '40', trade('x3')),
        leg('INCOMING', 'a-abc', '4', trade('x3')),
      ),
      operation('deposit', leg('INCOMING', 'c-gbp', '1000')),
      operation('withdrawal', leg('OUTGOING', 'a-btc', '0.05')),
      operation('staking_reward', leg('INCOMING', 'a-btc', '0.001')),
      operation('dividend', leg('INCOMING', 'c-gbp', '3')),
      operation('stake', leg('OUTGOING', 'a-btc', '0.2'), leg('INCOMING', 'a-btc', '0.2')),
      operation('deposit', leg('INCOMING', 'c-gbp', '7', { status: 'PENDING' })),
      operation('transfer', leg('INCOMING', 'a-abc', '1')),
      operation('empty'),
    ]);
    const { orders, cashFlows } = await readAllHistory(bitpanda, contextFor(net));
    expect(orders.map((o) => [o.ref, o.side, o.instrument.symbol, o.quantity, o.total])).toEqual([
      ['trade:x1', 'buy', 'BTC', '0.01', 40_000],
      ['trade:x2', 'sell', 'BTC', '0.001', 4_000],
      ['trade:x3', 'buy', 'ABC', '4', 4_000],
    ]);
    expect(orders[2]?.instrument.isin).toBe('GB00MADEUP01');
    expect(cashFlows.map((f) => [f.kind, f.amount, f.instrument?.symbol])).toEqual([
      ['fee', -200, 'BEST'],
      ['contribution', 100_000, undefined],
      ['transfer_out', -200_000, 'BTC'],
      ['interest', 4_000, 'BTC'],
      ['dividend', 300, undefined],
    ]);
  });

  it('reads a long history in parts, and later only the last weeks', async () => {
    const operations = Array.from({ length: 30 }, () =>
      operation('deposit', leg('INCOMING', 'c-gbp', '1')),
    );
    const net = internet(operations, {}, 1);
    const context = contextFor(net);
    expect(await bitpanda.readHistory?.(context)).toMatchObject({
      more: true,
      cursor: { readTo: null, walk: { after: '20' } },
    });
    const { cashFlows, cursor } = await readAllHistory(bitpanda, context);
    expect(cashFlows).toHaveLength(30);
    expect(cursor).toEqual({ readTo: NOW.getTime(), walk: null });
    net.asked.length = 0;
    await bitpanda.readHistory?.({ ...context, cursor });
    expect(net.asked[0]?.query.get('from')).toBe('2026-12-07T12:00:00.000Z');
  });
});
