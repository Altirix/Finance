import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { coinbase } from '../src/providers/coinbase';
import { contextWith, fakeInternet, readAllHistory, type Asked } from './provider-support';

const API = 'api.coinbase.com';
const NOW = new Date('2026-12-21T12:00:00Z');
const PEM = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({
  format: 'pem',
  type: 'sec1',
});

const gbp = (amount: string) => ({ amount, currency: 'GBP' });
const btc = (amount: string) => ({ amount, currency: 'BTC' });
let count = 0;
const row = (type: string, amount: object, native: string, more: object = {}) => ({
  id: `t${(count += 1)}`,
  type,
  status: 'completed',
  amount,
  native_amount: gbp(native),
  created_at: '2026-12-01T12:00:00Z',
  ...more,
});
type Row = ReturnType<typeof row>;

/** What each wallet holds. */
const BALANCES: Record<string, object> = { 'w-btc': btc('0.5'), 'w-gbp': gbp('25') };

function internet(rows: Record<string, Row[]>, rights: object = {}, size = 100) {
  const transactions = Object.fromEntries(
    Object.entries(rows).map(([wallet, all]) => [
      `${API}/v2/accounts/${wallet}/transactions`,
      ({ query }: Asked) => {
        const start = all.findIndex((r) => r.id === query.get('starting_after')) + 1;
        const data = all.slice(start, start + size);
        const more = start + size < all.length;
        return { data, pagination: { next_starting_after: more ? data.at(-1)?.id : null } };
      },
    ]),
  );
  return fakeInternet({
    [`${API}/api/v3/brokerage/key_permissions`]: () => ({
      can_view: true,
      can_trade: false,
      can_transfer: false,
      portfolio_uuid: 'made-up-portfolio',
      portfolio_type: 'DEFAULT',
      ...rights,
    }),
    [`${API}/api/v3/brokerage/market/products`]: () => ({ products: [] }),
    [`${API}/api/v3/brokerage/products`]: () => ({ products: [] }),
    [`${API}/api/v3/brokerage/transaction_summary`]: () => ({ fee_tier: {} }),
    [`${API}/v2/accounts`]: ({ query }: Asked) => {
      const ids = Object.keys(rows);
      // One wallet a page.
      const at = ids.indexOf(query.get('starting_after') ?? '') + 1;
      return {
        data: ids.slice(at, at + 1).map((id) => ({ id, balance: BALANCES[id] })),
        pagination: { next_starting_after: at + 1 < ids.length ? ids[at] : '' },
      };
    },
    ...transactions,
    'api.kraken.com/0/public/AssetPairs': () => ({
      error: [],
      result: { XXBTZGBP: { altname: 'XBTGBP', base: 'XXBT', quote: 'ZGBP' } },
    }),
    'api.kraken.com/0/public/Ticker': () => ({
      error: [],
      result: { XXBTZGBP: { c: ['40000', '1'] } },
    }),
    'api.kraken.com/0/public/Trades': ({ query }: Asked) => ({
      error: [],
      result: { XXBTZGBP: [['40000', '1', Number(query.get('since')) + 1]], last: '1' },
    }),
  });
}

const contextFor = ({ fetch }: ReturnType<typeof internet>) =>
  contextWith(fetch, {
    now: NOW,
    credentials: {
      apiKey: 'organizations/made-up/apiKeys/made-up',
      secret: String(PEM).replaceAll('\n', ''),
    },
  });

describe('Coinbase', () => {
  it('reads what every wallet holds now', async () => {
    const [account] = await coinbase.readNow(contextFor(internet({ 'w-btc': [], 'w-gbp': [] })));
    expect(account).toMatchObject({ externalId: 'made-up-portfolio', institution: 'coinbase' });
    expect(account?.data.values).toEqual([{ date: '2026-12-21', total: 2_002_500, cash: 2_500 }]);
    expect(account?.data.holdings?.items).toMatchObject([{ quantity: '0.5', value: 2_000_000 }]);
  });

  it.each([{ can_trade: true }, { can_transfer: true }])('refuses a key with %o', async (more) => {
    await expect(coinbase.readNow(contextFor(internet({}, more)))).rejects.toMatchObject({
      problem: 'key_too_powerful',
    });
  });

  it('tells purchases, transfers and rewards apart', async () => {
    const byCard = { details: { payment_method_name: 'Visa debit ending 0000' } };
    const byWallet = { details: { payment_method_name: 'GBP Wallet' } };
    const { orders, cashFlows } = await readAllHistory(
      coinbase,
      contextFor(
        internet({
          'w-btc': [
            row('buy', btc('0.01'), '410', byWallet),
            row('buy', btc('0.002'), '80', byCard),
            row('sell', btc('-0.001'), '-40', byCard),
            row('receive', btc('0.1'), '4000'),
            row('send', btc('-0.05'), '-2000'),
            row('staking_reward', btc('0.001'), '40'),
            row('staking_transfer', btc('-0.2'), '-8000'),
            row('something_new', btc('1'), '40000'),
            row('receive', btc('3'), '120000', { status: 'pending' }),
          ],
          'w-gbp': [
            row('fiat_deposit', gbp('500'), '500'),
            row('buy', gbp('-410'), '-410'),
            row('subscription', gbp('-5'), '-5'),
          ],
        }),
      ),
    );
    expect(orders.map((o) => [o.side, o.quantity, o.total])).toEqual([
      ['buy', '0.01', 41_000],
      ['buy', '0.002', 8_000],
      ['sell', '0.001', 4_000],
    ]);
    expect(cashFlows.map((f) => [f.kind, f.amount])).toEqual([
      ['contribution', 8_000],
      ['withdrawal', -4_000],
      ['transfer_in', 400_000],
      ['transfer_out', -200_000],
      ['interest', 4_000],
      ['contribution', 50_000],
      ['fee', -500],
    ]);
  });

  it('reads a long wallet in parts, and later only the last weeks', async () => {
    const day = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();
    const rows = Array.from({ length: 60 }, (_, n) =>
      row('receive', btc('0.01'), '400', { created_at: day(n) }),
    );
    const net = internet({ 'w-btc': rows, 'w-gbp': [] }, {}, 1);
    const context = contextFor(net);
    const first = await coinbase.readHistory?.(context);
    expect(first).toMatchObject({ more: true, cursor: { readTo: null } });
    const { cashFlows, cursor } = await readAllHistory(coinbase, context);
    expect(new Set(cashFlows.map((f) => f.ref)).size).toBe(60);
    expect(cursor).toEqual({ readTo: NOW.getTime(), walk: null });
    const again = await readAllHistory(coinbase, { ...context, cursor });
    expect(again.cashFlows).toHaveLength(16);
  });
});
