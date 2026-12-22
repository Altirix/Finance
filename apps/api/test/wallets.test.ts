import { describe, expect, it } from 'vitest';
import { bitcoin } from '../src/providers/bitcoin';
import { ethereum } from '../src/providers/ethereum';
import { contextWith, fakeInternet, readAllHistory, type Asked } from './provider-support';

/* The addresses are made up: the letters say so, and nobody has their keys. */

const NOW = new Date('2026-12-21T12:00:00Z');
const T = Date.parse('2026-12-01T12:00:00Z');
const DAY = 86_400_000;
const KRAKEN = 'api.kraken.com/0/public';
const prices = {
  [`${KRAKEN}/AssetPairs`]: () => ({
    error: [],
    result: {
      XXBTZGBP: { altname: 'XBTGBP', base: 'XXBT', quote: 'ZGBP' },
      XETHZGBP: { altname: 'ETHGBP', base: 'XETH', quote: 'ZGBP' },
      USDTZGBP: { altname: 'USDTGBP', base: 'USDT', quote: 'ZGBP' },
    },
  }),
  [`${KRAKEN}/Ticker`]: () => ({
    error: [],
    result: {
      XXBTZGBP: { c: ['40000', '1'] },
      XETHZGBP: { c: ['2000', '1'] },
      USDTZGBP: { c: ['0.8', '1'] },
    },
  }),
  [`${KRAKEN}/Trades`]: ({ query }: Asked) => {
    const price = { XBTGBP: '40000', ETHGBP: '2000', USDTGBP: '0.8' }[query.get('pair') ?? ''];
    const result = { pair: [[price, '1', Number(query.get('since')) + 1]], last: '1' };
    return { error: [], result };
  },
};

describe('a bitcoin wallet', () => {
  const A = `1${'MadeUp'.repeat(5)}A`;
  const B = `bc1q${'madeup'.replaceAll(/[^a]/g, 'x').repeat(6)}`;
  const OTHER = `3${'Nobody'.replaceAll('o', 'x').repeat(5)}`;
  const EXPLORER = 'blockstream.info/api/address';
  const BTC = 100_000_000;

  let count = 0;
  type Side = [address: string, value: number];
  const sides = (all: Side[]) =>
    all.map(([scriptpubkey_address, value]) => ({ scriptpubkey_address, value }));
  const tx = (from: Side[], to: Side[], more: object = {}) => ({
    txid: `tx${(count += 1)}`,
    fee: 10_000,
    vin: sides(from).map((prevout) => ({ prevout })),
    vout: sides(to),
    status: { confirmed: true, block_time: T / 1000 },
    ...more,
  });
  const listed = (address: string, rows: ReturnType<typeof tx>[]) => {
    const path = `${EXPLORER}/${address}/txs/chain`;
    const pages: Record<string, () => unknown> = { [path]: () => rows.slice(0, 25) };
    for (let at = 25; at <= rows.length; at += 25) {
      pages[`${path}/${rows[at - 1]?.txid}`] = () => rows.slice(at, at + 25);
    }
    return pages;
  };
  const contextFor = (addresses: string, routes: Record<string, () => unknown> = {}) => {
    const net = fakeInternet({ ...prices, ...routes });
    return {
      asked: net.asked,
      context: contextWith(net.fetch, { now: NOW, credentials: { addresses } }),
    };
  };

  it('adds up its addresses', async () => {
    const held = (funded_txo_sum: number, spent_txo_sum: number) => () => ({
      chain_stats: { funded_txo_sum, spent_txo_sum },
    });
    const { context } = contextFor(` ${A}, ${B.toUpperCase()}\n${A}`, {
      [`${EXPLORER}/${A}`]: held(BTC, BTC / 2),
      [`${EXPLORER}/${B}`]: held(1, 0),
    });
    const [account] = await bitcoin.readNow(context);
    expect(account?.data.holdings?.items).toMatchObject([
      { quantity: '0.50000001', value: 2_000_000 },
    ]);
  });

  it.each(['', 'hello', `${A} xpub6MadeUp`, `0x${'0'.repeat(40)}`])('refuses %j', async (text) => {
    const { context, asked } = contextFor(text);
    await expect(bitcoin.readNow(context)).rejects.toMatchObject({ problem: 'key_refused' });
    expect(asked).toEqual([]);
  });

  it.each([
    [400, 'key_refused'],
    [404, 'unexpected'],
  ])('names a problem from status %i', async (status, problem) => {
    const { context } = contextFor(A, {
      [`${EXPLORER}/${A}`]: () => new Response('no', { status }),
    });
    await expect(bitcoin.readNow(context)).rejects.toMatchObject({ problem });
  });

  it('tells what came in from what went out, with the fee apart', async () => {
    // 0.05 to someone else, and the change back to the other address.
    const change = tx(
      [[A, BTC / 10]],
      [
        [OTHER, BTC / 20],
        [B, BTC / 20 - 10_000],
      ],
    );
    const between = tx([[A, BTC / 10]], [[B, BTC / 10 - 10_000]]);
    const toBoth = tx(
      [[OTHER, BTC]],
      [
        [A, BTC / 10],
        [B, BTC / 10],
      ],
    );
    const { context } = contextFor(`${A} ${B}`, {
      ...listed(A, [
        change,
        between,
        toBoth,
        tx([[OTHER, BTC]], [[A, BTC]], { status: { confirmed: false } }),
      ]),
      ...listed(B, [change, between, toBoth]),
    });
    const { cashFlows } = await readAllHistory(bitcoin, context);
    expect(cashFlows.map((f) => [f.kind, f.amount])).toEqual([
      ['transfer_out', -399_600],
      ['fee', -400],
      ['transfer_out', -399_600],
      ['fee', -400],
      ['transfer_in', 400_000],
      ['transfer_in', 199_600],
      ['transfer_in', 399_600],
      ['transfer_in', 400_000],
    ]);
    expect(new Set(cashFlows.map((f) => f.ref)).size).toBe(8);
  });

  it('reads an address that was added later from its start', async () => {
    const one = tx([[OTHER, BTC]], [[A, BTC / 10]]);
    const two = tx([[OTHER, BTC]], [[B, BTC / 10]]);
    const routes = { ...listed(A, [one]), ...listed(B, [two]) };
    const { cursor } = await readAllHistory(bitcoin, contextFor(A, routes).context);
    const later = contextFor(`${A} ${B}`, routes).context;
    const { cashFlows } = await readAllHistory(bitcoin, { ...later, cursor });
    expect(cashFlows.map((f) => f.ref.split(':')[0])).toEqual([two.txid]);
  });

  it('reads a long history in parts, and later only the last days', async () => {
    const rows = Array.from({ length: 510 }, (_, n) =>
      tx([[OTHER, BTC]], [[A, BTC / 100]], {
        status: { confirmed: true, block_time: (NOW.getTime() - n * DAY) / 1000 },
      }),
    );
    const { context, asked } = contextFor(A, listed(A, rows));
    expect(await bitcoin.readHistory?.(context)).toMatchObject({ more: true });
    const { cashFlows, cursor } = await readAllHistory(bitcoin, context);
    expect(cashFlows).toHaveLength(510);
    expect(cursor).toMatchObject({ readTo: NOW.getTime(), walk: null });
    asked.length = 0;
    const again = await readAllHistory(bitcoin, { ...context, cursor });
    expect(again.cashFlows).toHaveLength(3);
    expect(asked.filter((a) => a.path.startsWith(EXPLORER))).toHaveLength(1);
  });
});

describe('an Ethereum wallet', () => {
  const ME = `0x${'ab'.repeat(20)}`;
  const OTHER = `0x${'cd'.repeat(20)}`;
  const USDT = '0xdAC17F958D2ee523a2206206994597C13D831ec7';
  const WETH = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2';
  const API = `api.blockscout.com/1/api/v2/addresses/${ME}`;
  const at = (time: number) => new Date(time).toISOString();

  const change = (block_number: number, delta: string, time = T) => ({
    block_number,
    block_timestamp: at(time),
    delta,
    value: '0',
  });
  let count = 0;
  const transfer = (from: string, to: string, address_hash: string, value: string | null) => ({
    transaction_hash: '0xmadeup',
    log_index: (count += 1),
    timestamp: at(T),
    from: { hash: from },
    to: { hash: to },
    token: { address_hash },
    total: value === null ? { token_id: '7' } : { value, decimals: '6' },
  });
  type Routes = Record<string, (asked: Asked) => unknown>;
  const contextFor = (routes: Routes = {}, address = ME.toUpperCase().replace('0X', '0x')) => {
    const net = fakeInternet({ ...prices, ...routes });
    const credentials = { address, key: 'made-up' };
    return { asked: net.asked, context: contextWith(net.fetch, { now: NOW, credentials }) };
  };

  it('reads ether and the tokens it knows by their contract', async () => {
    const { context, asked } = contextFor({
      [API]: () => ({ coin_balance: '1500000000000000000' }),
      [`${API}/token-balances`]: () => [
        { value: '500000000000000000', token: { address_hash: WETH, symbol: 'WETH' } },
        { value: '100000000', token: { address_hash: USDT, symbol: 'USDT' } },
        { value: '999000000', token: { address_hash: OTHER, symbol: 'USDT' } },
        { value: '1', token: null },
      ],
    });
    const [account] = await ethereum.readNow(context);
    expect(
      account?.data.holdings?.items.map((h) => [h.instrument.symbol, h.quantity, h.value]),
    ).toEqual([
      ['ETH', '2', 400_000],
      ['USDT', '100', 8_000],
    ]);
    expect(account?.externalId).toBe(ME);
    // In a header, so it is in no log of addresses.
    expect(asked[0]?.headers.get('authorization')).toBe('Bearer made-up');
    expect(asked[0]?.query.toString()).toBe('');
  });

  it('reads an address that was never used', async () => {
    const none = () => new Response('{}', { status: 404 });
    const { context } = contextFor({
      [API]: none,
      [`${API}/token-balances`]: none,
      [`${API}/coin-balance-history`]: none,
      [`${API}/token-transfers`]: none,
    });
    const [account] = await ethereum.readNow(context);
    expect(account?.data.values).toEqual([{ date: '2026-12-21', total: 0, cash: 0 }]);
    expect((await readAllHistory(ethereum, context)).cashFlows).toEqual([]);
  });

  it('refuses what is not an address', async () => {
    const { context, asked } = contextFor({}, 'made-up.eth');
    await expect(ethereum.readNow(context)).rejects.toMatchObject({ problem: 'key_refused' });
    expect(asked).toEqual([]);
  });

  it.each([
    [401, 'key_refused'],
    [402, 'busy'],
    [422, 'unexpected'],
  ])('names a problem from status %i', async (status, problem) => {
    const { context } = contextFor({ [API]: () => new Response('{}', { status }) });
    await expect(ethereum.readNow(context)).rejects.toMatchObject({ problem });
  });

  it('reads ether and tokens that moved, page by page', async () => {
    const { context } = contextFor({
      [`${API}/coin-balance-history`]: ({ query }) =>
        query.get('block_number') === '20'
          ? { items: [change(10, '1000000000000000000')], next_page_params: null }
          : {
              items: [change(20, '-500000000000000000'), change(19, '0')],
              next_page_params: { block_number: 20, items_count: 50, index: null },
            },
      [`${API}/token-transfers`]: ({ query }) => ({
        items:
          query.get('type') === 'ERC-20'
            ? [
                transfer(OTHER, ME, USDT, '100000000'),
                transfer(ME, OTHER, USDT, '50000000'),
                transfer(ME, ME, USDT, '1000000'),
                transfer(OTHER, ME, OTHER, '1000000'),
                transfer(OTHER, ME, USDT, null),
              ]
            : [],
        next_page_params: null,
      }),
    });
    const { cashFlows } = await readAllHistory(ethereum, context);
    expect(cashFlows.map((f) => [f.kind, f.instrument?.symbol, f.amount])).toEqual([
      ['transfer_out', 'ETH', -100_000],
      ['transfer_in', 'ETH', 200_000],
      ['transfer_in', 'USDT', 8_000],
      ['transfer_out', 'USDT', -4_000],
    ]);
  });

  it('reads a long history in parts, and later only the last days', async () => {
    const { context, asked } = contextFor({
      [`${API}/coin-balance-history`]: ({ query }) => {
        const n = Number(query.get('n') ?? 0);
        return {
          items: [change(1000 - n, '1000000000000000000', NOW.getTime() - n * DAY)],
          next_page_params: n < 29 ? { n: n + 1 } : null,
        };
      },
      [`${API}/token-transfers`]: () => ({ items: [], next_page_params: null }),
    });
    expect(await ethereum.readHistory?.(context)).toMatchObject({
      more: true,
      cursor: { walk: { place: { list: 0, page: { n: 20 } } } },
    });
    const { cashFlows, cursor } = await readAllHistory(ethereum, context);
    expect(cashFlows).toHaveLength(30);
    asked.length = 0;
    const again = await readAllHistory(ethereum, { ...context, cursor });
    expect(again.cashFlows).toHaveLength(3);
  });
});
