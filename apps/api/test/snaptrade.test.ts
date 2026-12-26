import { costFromOrders, londonDay, withShareMoves } from '@finance/core';
import { describe, expect, it } from 'vitest';
import { snaptrade, snapTradeSignature } from '../src/providers/snaptrade';
import {
  contextWith,
  fakeInternet,
  POUND_PRICES,
  readAllHistory,
  type Asked,
} from './provider-support';

const HOST = 'api.snaptrade.com';
const AS_OF = '2026-12-21T11:59:00Z';
const credentials = { clientId: 'MADE-UP', consumerKey: 'made up key' };

const login = (id: string, slug: string, more: object = {}) => ({
  id,
  brokerage: { slug, name: slug },
  type: 'read',
  disabled: false,
  ...more,
});
const account = (id: string, login: string, more: object = {}) => ({
  kind: 'investment',
  id,
  connection_id: login,
  display_name: null,
  masked_account_number: '****0001',
  institution_account_id: `${id}-at-broker`,
  raw_type: null,
  is_paper: false,
  sync_status: { transactions: { initial_sync_completed: true } },
  ...more,
});
const stock = (id: string, more: object = {}) => ({
  kind: 'stock',
  id,
  symbol: 'MADE.L',
  raw_symbol: 'MADE',
  description: 'Made-up plc',
  currency: 'GBP',
  ...more,
});
const money = (amount: string, currency = 'GBP') => ({ amount, currency });

function routes(options: {
  logins?: object[];
  accounts?: object[];
  net?: object | null;
  cash?: object[];
  positions?: object[];
}) {
  const { net = money('1500.00'), cash = [money('500.00')], positions = [] } = options;
  const accounts = options.accounts ?? [account('a1', 'l1')];
  const details = Object.fromEntries(
    (accounts as { id: string }[]).flatMap(({ id }) => [
      [
        `${HOST}/accounts/${id}/balances/v2`,
        () => ({ net_value: net, cash, data_freshness: { as_of: AS_OF } }),
      ],
      [
        `${HOST}/accounts/${id}/positions/all`,
        () => ({ results: positions, data_freshness: { as_of: AS_OF } }),
      ],
    ]),
  );
  return {
    ...POUND_PRICES,
    [`${HOST}/authorizations`]: () => options.logins ?? [login('l1', 'AJ-BELL')],
    [`${HOST}/accounts/all`]: () => ({ results: accounts }),
    ...details,
  };
}
const readNow = (options: Parameters<typeof routes>[0]) =>
  snaptrade.readNow(contextWith(fakeInternet(routes(options)).fetch, { credentials }));

it('goes by its own name, not by the name of a broker', () => {
  expect(snaptrade.name).toBe('SnapTrade');
});

it('signs the path and the query, as SnapTrade documents', async () => {
  const { fetch, asked } = fakeInternet(routes({}));
  await snaptrade.readNow(contextWith(fetch, { credentials }));
  const [first] = asked;
  expect(first?.query.toString()).toBe('clientId=MADE-UP&timestamp=1797854400');
  // Made with: printf '%s' "$message" | openssl dgst -sha256 -hmac 'made%20up%20key' -binary | base64
  expect(first?.headers.get('signature')).toBe('mAdEdC5zUiFu0d4ZetSTMFIk8sWWprK69kjBLkLZW2c=');
  expect(snapTradeSignature('a', '/x', '')).not.toBe(snapTradeSignature('b', '/x', ''));
});

describe('SnapTrade now', () => {
  it('reads values, cash and holdings', async () => {
    const [read, ...others] = await readNow({
      positions: [
        {
          instrument: stock('i1'),
          units: '10',
          price: '60.5',
          cost_basis: '50',
          currency: 'GBP',
        },
        { instrument: stock('i1'), units: '2', price: '60.5', cost_basis: '55', currency: 'GBP' },
        // In pence, with the ISIN as its symbol.
        {
          instrument: {
            kind: 'mutualfund',
            id: 'i2',
            raw_symbol: 'GB00B0000001',
            description: 'Made-up fund',
          },
          units: '100',
          price: '250',
          cost_basis: null,
          currency: 'GBX',
        },
        {
          instrument: { kind: 'cef', id: 'i6', raw_symbol: 'TRST', description: 'Made-up trust' },
          units: '10',
          price: '20',
          currency: 'GBP',
        },
        { instrument: { kind: 'cash', code: 'GBP' }, units: '500', price: '1', currency: 'GBP' },
        { instrument: stock('i3'), units: '1', price: '1', currency: 'GBP', cash_equivalent: true },
        { instrument: stock('i4'), units: '0', price: '1', currency: 'GBP' },
        { instrument: { kind: 'option', id: 'i5' }, units: '1', price: '1', currency: 'USD' },
      ],
    });
    expect(others).toEqual([]);
    expect(read).toMatchObject({
      externalId: 'ajbell:a1-at-broker',
      name: 'AJ Bell ****0001',
      institution: 'ajbell',
    });
    expect(read?.data).toMatchObject({
      currency: 'GBP',
      values: [{ date: '2026-12-21', total: 150_000, cash: 50_000 }],
      holdings: {
        date: '2026-12-21',
        items: [
          { instrument: { kind: 'share', symbol: 'MADE' }, cost: 61_000, value: 72_600 },
          { instrument: { kind: 'fund', isin: 'GB00B0000001' }, cost: null, value: 25_000 },
          { instrument: { kind: 'etf', symbol: 'TRST' }, cost: null, value: 20_000 },
        ],
      },
    });
    expect(read?.data.holdings?.items[0]?.quantity).toBe('12');
  });

  it('turns dollars into pounds, but not what was paid for a holding', async () => {
    const [read] = await readNow({
      logins: [login('l1', 'ROBINHOOD')],
      net: money('250.00', 'USD'),
      cash: [money('50.00', 'USD'), money('1.00')],
      positions: [
        {
          instrument: stock('i1', { currency: 'USD' }),
          units: '2',
          price: '100',
          cost_basis: '80',
          currency: 'USD',
        },
      ],
    });
    expect(read).toMatchObject({
      institution: 'robinhood',
      data: {
        currency: 'GBP',
        values: [{ total: 20_000, cash: 4100 }],
        holdings: { items: [{ cost: null, value: 16_000 }] },
      },
    });
  });

  it('gives no value when the broker gives none, or in a currency without a price', async () => {
    const [none] = await readNow({ net: null });
    expect(none?.data.values).toBeUndefined();
    const [odd] = await readNow({
      cash: [money('5', 'XTS')],
      positions: [{ instrument: stock('i1'), units: '1', price: '1', currency: 'XTS' }],
    });
    expect(odd?.data.values).toEqual([{ date: '2026-12-21', total: 150_000, cash: null }]);
    expect(odd?.data.holdings?.items[0]).toMatchObject({ cost: null, value: null });
  });

  it.each([
    ['Lifetime ISA', 'isa_lifetime'],
    ['STOCKS_AND_SHARES_ISA', 'isa_stocks'],
    ['Cash ISA', 'isa_cash'],
    ['SIPP', 'pension_personal'],
    ['Dealing account', 'general'],
    ['Something', undefined],
  ])('knows the type of %s', async (raw_type, type) => {
    const [read] = await readNow({ accounts: [account('a1', 'l1', { raw_type })] });
    expect(read?.type).toBe(type);
  });

  it('leaves out practice accounts and bank accounts', async () => {
    const read = await readNow({
      logins: [login('l1', 'AJ-BELL'), login('l2', 'ROBINHOOD')],
      accounts: [
        account('a1', 'l1', { display_name: 'My AJ Bell ISA', institution_account_id: null }),
        account('a2', 'gone'),
        account('a3', 'l1', { is_paper: true }),
        account('a4', 'l1', { kind: 'deposit' }),
      ],
    });
    expect(read.map((a) => [a.externalId, a.name])).toEqual([['ajbell:a1', 'My AJ Bell ISA']]);
  });

  it('goes on without a broker that is signed out', async () => {
    const read = await readNow({
      logins: [login('l1', 'AJ-BELL', { disabled: true }), login('l2', 'ROBINHOOD')],
      accounts: [account('a1', 'l1'), account('a2', 'l2')],
    });
    expect(read[0]).toMatchObject({ problem: 'sign_in_again', data: { currency: 'GBP' } });
    expect(read[1]?.problem).toBeUndefined();
    expect(read[1]?.data.values).toHaveLength(1);
  });

  it('reads a broker that Finance has no name for', async () => {
    const read = await readNow({
      logins: [
        login('l1', 'QUESTRADE', { brokerage: { slug: 'QUESTRADE', name: 'Questrade' } }),
        login('l2', '', { brokerage: { slug: null, name: null } }),
        login('l3', 'VANGUARD-UK'),
        login('l4', 'TRADING212'),
      ],
      accounts: ['1', '2', '3', '4'].map((n) => account(`a${n}`, `l${n}`)),
    });
    expect(read.map((a) => [a.externalId, a.institution, a.name, a.type])).toEqual([
      ['questrade:a1-at-broker', 'other', 'Questrade ****0001', 'general'],
      ['other:a2-at-broker', 'other', 'Broker ****0001', 'general'],
      ['vanguarduk:a3-at-broker', 'vanguarduk', 'Vanguard UK ****0001', undefined],
      ['trading212:a4-at-broker', 'trading212', 'Trading 212 ****0001', undefined],
    ]);
  });

  it('reads nothing from a broker where it could trade, and goes on with the others', async () => {
    const read = await readNow({
      logins: [login('l1', 'ROBINHOOD', { type: 'trade' }), login('l2', 'AJ-BELL')],
      accounts: [account('a1', 'l1'), account('a2', 'l2')],
    });
    expect(read[0]).toMatchObject({ problem: 'key_too_powerful', data: { currency: 'GBP' } });
    expect(read[0]?.data.values).toBeUndefined();
    expect(read[1]?.data.values).toHaveLength(1);
  });

  it.each([
    [401, 'key_refused'],
    [402, 'sign_in_again'],
    [403, 'key_lacks_access'],
    [429, 'busy'],
    [503, 'unreachable'],
    [404, 'unexpected'],
  ])('names what status %i means', async (status, problem) => {
    const { fetch } = fakeInternet({
      [`${HOST}/authorizations`]: () => Response.json({}, { status }),
    });
    await expect(snaptrade.readNow(contextWith(fetch, { credentials }))).rejects.toMatchObject({
      problem,
    });
  });
});

describe('SnapTrade history', () => {
  const item = (type: string, amount: string, more: object = {}) => ({
    transaction_id: null,
    type,
    date: '2026-07-01T00:00:00Z',
    description: '',
    instrument: null,
    priced_in: { kind: 'cash', code: 'GBP' },
    amount,
    price: null,
    units: '0',
    fee: '0',
    fx_rate: null,
    ...more,
  });
  const A1 = 'ajbell:a1-at-broker';

  function open(items: object[], options: Parameters<typeof routes>[0] = {}, pageSize = 1000) {
    const internet = fakeInternet({
      ...routes(options),
      [`${HOST}/accounts/a1/transactions`]: ({ query }: Asked) => {
        const offset = Number(query.get('offset'));
        const data = items.slice((offset / 1000) * pageSize, (offset / 1000 + 1) * pageSize);
        // The fake pages are short, so the total is counted in full ones.
        const total = Math.ceil(items.length / pageSize) * 1000;
        return { data, pagination: { offset, limit: 1000, total } };
      },
      [`${HOST}/accounts/a2/transactions`]: () => ({ data: [], pagination: { total: 0 } }),
    });
    const read = (cursor: unknown = null, ids = [A1]) =>
      readAllHistory(
        snaptrade,
        contextWith(internet.fetch, {
          credentials,
          cursor,
          accounts: ids.map((externalId) => ({ externalId, currency: 'GBP' })),
        }),
      );
    return { ...internet, read };
  }

  it('reads purchases and sales', async () => {
    const { orders, cashFlows } = await open([
      item('BUY', '-651.30', {
        transaction_id: 'T1',
        instrument: stock('i1'),
        units: '2',
        price: '325',
        fee: '1.30',
      }),
      // In pence, without a price.
      item('SELL', '30000', {
        instrument: stock('i1'),
        units: '-4',
        priced_in: { kind: 'cash', code: 'GBX' },
      }),
      item('REI', '-16', {
        instrument: stock('i2'),
        units: '1',
        price: '16',
        priced_in: { kind: 'cash', code: 'USD' },
      }),
    ]).read();
    expect(cashFlows).toEqual([]);
    expect(orders).toMatchObject([
      { ref: 'transaction:T1', side: 'buy', quantity: '2', unitPrice: '325', total: 65_130 },
      { side: 'sell', quantity: '4', unitPrice: '75', priceCurrency: 'GBP', total: 30_000 },
      // The dollar rate of that day, not of now.
      { side: 'buy', unitPrice: '16', priceCurrency: 'USD', total: 1000 },
    ]);
    expect(orders.map((o) => o.fees)).toEqual([130, null, null]);
  });

  it('reads money in and out, and tells what was added for you', async () => {
    const { cashFlows } = await open([
      item('CONTRIBUTION', '100', { description: 'Subscription' }),
      item('CONTRIBUTION', '25', { description: 'Lifetime ISA bonus' }),
      item('CONTRIBUTION', '20', { description: 'Tax relief' }),
      item('CONTRIBUTION', '30', { description: 'Employer payment' }),
      item('CONTRIBUTION', '40', { description: 'Cash transfer' }),
      item('WITHDRAWAL', '10'),
      item('DIVIDEND', '3', { instrument: stock('i1'), units: '0' }),
      item('INTEREST', '-1'),
      item('FEE', '2'),
      item('TAX', '-2'),
      item('TRANSFER', '-7'),
      item('EXTERNAL_ASSET_TRANSFER_IN', '8'),
      item('SPLIT', '9'),
      item('CONTRIBUTION', '0'),
    ]).read();
    expect(cashFlows.map((f) => [f.kind, f.amount])).toEqual([
      ['contribution', 10_000],
      ['government_bonus', 2500],
      ['tax_relief', 2000],
      ['employer_contribution', 3000],
      ['transfer_in', 4000],
      ['withdrawal', -1000],
      ['dividend', 300],
      ['interest', -100],
      ['fee', -200],
      ['tax', -200],
      ['transfer_out', -700],
      ['transfer_in', 800],
    ]);
    expect(cashFlows[0]?.date).toBe('2026-07-01');
    expect(cashFlows[6]?.instrument?.localId).toBe('i1');
  });

  it('leaves out what it cannot value or name', async () => {
    const { orders, cashFlows } = await open([
      item('BUY', '-5', { units: '1' }),
      item('BUY', '-5', { instrument: { kind: 'option', id: 'o' }, units: '1' }),
      item('BUY', '-5', { instrument: stock('i1') }),
      item('CONTRIBUTION', '5', { priced_in: { kind: 'cash', code: 'XTS' } }),
    ]).read();
    expect(orders).toEqual([]);
    expect(cashFlows).toEqual([]);
  });

  it('reads units that came or went without money', async () => {
    const { orders, shareMoves, cashFlows } = await open([
      item('SPLIT', '0', { transaction_id: 'T1', instrument: stock('i1'), units: '30' }),
      item('STOCK_DIVIDEND', '0', { instrument: stock('i1'), units: '1' }),
      // The two sides of a merger, in the types brokers use for one.
      item('ADJUSTMENT', '0', { instrument: stock('i2'), units: '-10', amount: null }),
      item('BUY', '0', { instrument: stock('i3'), units: '17' }),
      item('SELL', '0', { instrument: stock('i4'), units: '5' }),
      // About cash or options, from another broker, or without units.
      item('DIVIDEND', '0', { instrument: stock('i1'), units: '40' }),
      item('OPTIONEXPIRATION', '0', { instrument: stock('i1'), units: '1' }),
      item('EXTERNAL_ASSET_TRANSFER_IN', '0', { instrument: stock('i1'), units: '3' }),
      item('ADJUSTMENT', '0', { instrument: stock('i1') }),
      item('ADJUSTMENT', '0', { units: '4' }),
    ]).read();
    expect(orders).toEqual([]);
    expect(cashFlows).toEqual([]);
    expect(shareMoves.map((m) => [m.instrument.localId, m.kind, m.quantity])).toEqual([
      ['i1', 'split', '30'],
      ['i1', 'split', '1'],
      ['i2', 'swap', '-10'],
      ['i3', 'swap', '17'],
      ['i4', 'swap', '-5'],
    ]);
    expect(shareMoves[0]).toMatchObject({ ref: 'transaction:T1', date: '2026-07-01' });
  });

  it('knows what shares cost in pounds that split twice', async () => {
    const dollars = {
      instrument: stock('i1', { currency: 'USD' }),
      priced_in: { kind: 'cash', code: 'USD' },
    };
    const { orders, shareMoves, cashFlows } = await open([
      item('BUY', '-32', { ...dollars, units: '1.75', date: '2024-08-01T00:00:00Z' }),
      // Some brokers write the worth of the new shares beside a split.
      item('SPLIT', '900', { ...dollars, units: '18', date: '2024-06-10T00:00:00Z' }),
      item('SPLIT', '0', { ...dollars, units: '1.5', date: '2021-07-20T00:00:00Z' }),
      item('BUY', '-160', { ...dollars, units: '0.5', date: '2021-01-04T00:00:00Z' }),
    ]).read();
    expect(cashFlows).toEqual([]);
    const ledger = withShareMoves(
      orders
        .map((o) => ({ ...o, instrumentId: o.instrument.localId, date: londonDay(o.executedAt) }))
        .reverse(),
      shareMoves.map((m) => ({ ...m, instrumentId: m.instrument.localId })),
    );
    // 192 dollars at 1.6 to the pound, for 0.5 × 4 × 10 + 1.75 shares.
    expect(costFromOrders(ledger.get('i1') ?? [], '21.75')).toBe(12_000);
  });

  it('reads everything again when an older version of the code read it', async () => {
    const { read, asked } = open([]);
    const readTo = { [A1]: Date.parse('2026-12-20T00:00:00Z') };
    const { cursor } = await read({ readTo, left: null });
    await read(cursor);
    const starts = asked
      .filter((a) => a.path.endsWith('/transactions'))
      .map((a) => a.query.get('startDate'));
    expect(starts).toEqual([null, '2026-11-21']);
  });

  it('counts equal transactions without an id, on every page', async () => {
    const equal = [item('INTEREST', '1'), item('INTEREST', '1'), item('INTEREST', '1')];
    const first = await open(equal, {}, 2).read();
    const again = await open(equal, {}, 2).read();
    const refs = first.cashFlows.map((f) => f.ref);
    expect(new Set(refs).size).toBe(3);
    expect(again.cashFlows.map((f) => f.ref)).toEqual(refs);
  });

  it('reads every account, and later only what is new', async () => {
    const both = {
      logins: [login('l1', 'AJ-BELL'), login('l2', 'ROBINHOOD')],
      accounts: [account('a1', 'l1'), account('a2', 'l2')],
    };
    const { read, asked } = open([item('INTEREST', '1')], both);
    const asks = () => asked.filter((a) => a.path.endsWith('/transactions'));
    const { cursor } = await read(null, [A1, 'robinhood:a2-at-broker']);
    expect(asks().map((a) => a.path)).toEqual([
      `${HOST}/accounts/a1/transactions`,
      `${HOST}/accounts/a2/transactions`,
    ]);
    expect(asks()[0]?.query.get('startDate')).toBeNull();
    await read(cursor);
    expect(asks()[2]?.query.get('startDate')).toBe('2026-11-21');
  });

  it('starts from the beginning again while SnapTrade still collects', async () => {
    const collecting = { sync_status: { transactions: { initial_sync_completed: false } } };
    const { read } = open([item('INTEREST', '1')], {
      accounts: [account('a1', 'l1', collecting)],
    });
    const { cursor, cashFlows } = await read();
    expect(cashFlows).toHaveLength(1);
    expect(cursor).toEqual({ readTo: {}, left: null, version: 3 });
  });

  it('skips a broker that is signed out, or an account that is gone', async () => {
    const { read, asked } = open([], { logins: [login('l1', 'AJ-BELL', { disabled: true })] });
    await read(null, [A1, 'robinhood:gone']);
    await read(null, []);
    expect(asked.some((a) => a.path.endsWith('/transactions'))).toBe(false);
  });
});
