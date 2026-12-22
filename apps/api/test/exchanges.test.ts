import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { restorePem } from '../src/providers/ccxt-client';
import { exchanges } from '../src/providers/exchanges';
import type { Connector } from '../src/providers/types';
import { contextWith, fakeInternet, readAllHistory, type Asked } from './provider-support';

/*
 * Every exchange tells the same made-up story in its own words. There: 0.5 bitcoin and 100 tether
 * are held, 0.1 bitcoin came in, 0.05 went out for a fee of 0.001, and 0.01 was bought for 500
 * tether with a fee of 0.5. A bitcoin is 50,000 tether, and a tether is 80p at Kraken.
 */

const T = Date.parse('2026-12-01T12:00:00Z');
const TIME = '2026-12-01 12:00:00';
const KRAKEN = 'api.kraken.com/0/public';
const ok = (result: unknown) => ({ error: [], result });
const kraken = {
  [`${KRAKEN}/AssetPairs`]: () =>
    ok({
      USDTZGBP: { altname: 'USDTGBP', base: 'USDT', quote: 'ZGBP' },
      XXBTZGBP: { altname: 'XBTGBP', base: 'XXBT', quote: 'ZGBP' },
    }),
  [`${KRAKEN}/Ticker`]: () =>
    ok({ USDTZGBP: { c: ['0.8', '1'] }, XXBTZGBP: { c: ['40000', '1'] } }),
  [`${KRAKEN}/Trades`]: ({ query }: Asked) =>
    ok({
      pair: [
        [query.get('pair') === 'USDTGBP' ? '0.8' : '40000', '1', Number(query.get('since')) + 1],
      ],
      last: '1',
    }),
};

type Routes = Record<string, (asked: Asked) => unknown>;
type Row = Record<string, unknown> | unknown[];

/** The rows, when T is in the period that was asked for. */
const during = (from: unknown, to: unknown, rows: Row[], unit = 1) =>
  Number(from) * unit <= T && T <= Number(to) * unit ? rows : [];
const inQuery =
  (from: string, to: string, rows: Row[], unit = 1) =>
  ({ query }: Asked) =>
    during(query.get(from), query.get(to), rows, unit);
const wrapped =
  (answer: (asked: Asked) => unknown, wrap: (rows: unknown) => unknown) => (asked: Asked) =>
    wrap(answer(asked));

const okx = (data: unknown) => ({ code: '0', msg: '', data });
const bybit = (result: unknown) => ({ retCode: 0, retMsg: 'OK', result });
const crypto = (result: unknown) => ({ id: 1, method: 'x', code: 0, result });
const bitget = (data: unknown) => ({ code: '00000', msg: 'success', data });
const coinmate = (data: unknown) => ({ error: false, errorMessage: null, data });

const STORIES: Record<string, Routes> = {
  revolutx: {
    'revx.revolut.com/api/1.0/public/configuration/pairs': () => ({
      'BTC/USDT': { base: 'BTC', quote: 'USDT', base_step: '0.0000001', quote_step: '0.01' },
    }),
    'revx.revolut.com/api/1.0/balances': () => [
      { currency: 'BTC', available: '0.5', reserved: '0', total: '0.5' },
      { currency: 'USDT', available: '100', reserved: '0', total: '100' },
    ],
    'revx.revolut.com/api/1.0/tickers': () => ({ data: [] }),
    'revx.revolut.com/api/1.0/orders/historical': wrapped(
      inQuery('start_date', 'end_date', [
        {
          id: 'b1',
          symbol: 'BTC/USDT',
          side: 'buy',
          type: 'limit',
          quantity: '0.01',
          filled_quantity: '0.01',
          leaves_quantity: '0',
          price: '50000',
          average_fill_price: '50000',
          status: 'filled',
          total_fee: '0.5',
          fee_currency: 'USDT',
          created_date: T,
          updated_date: T,
        },
      ]),
      (data) => ({ data }),
    ),
  },
  bitstamp: {
    'www.bitstamp.net/api/v2/markets/': () => [
      {
        name: 'BTC/USDT',
        market_symbol: 'btcusdt',
        base_currency: 'BTC',
        base_decimals: 8,
        counter_currency: 'USDT',
        counter_decimals: 2,
        minimum_order_value: '10',
        trading: 'Enabled',
        market_type: 'SPOT',
      },
    ],
    'www.bitstamp.net/api/v2/ticker/': () => [{ pair: 'BTC/USDT', last: '50000' }],
    'www.bitstamp.net/api/v2/account_balances/': () => [
      { currency: 'btc', total: '0.5', available: '0.5', reserved: '0' },
      { currency: 'usdt', total: '100', available: '100', reserved: '0' },
    ],
    'www.bitstamp.net/api/v2/user_transactions/': ({ body }) =>
      body.get('offset') !== '0'
        ? []
        : [
            {
              id: 'b1',
              order_id: 5,
              type: '2',
              datetime: TIME,
              fee: '0.5',
              btc: '0.01',
              usdt: '-500',
              btc_usdt: '50000',
            },
            { id: 'w1', type: '1', datetime: TIME, fee: '0.001', btc: '-0.05', usdt: 0 },
            { id: 'd1', type: '0', datetime: TIME, fee: '0', btc: '0.1', usdt: 0 },
          ],
  },
  okx: {
    'www.okx.com/api/v5/public/instruments': () =>
      okx([
        {
          instId: 'BTC-USDT',
          instType: 'SPOT',
          baseCcy: 'BTC',
          quoteCcy: 'USDT',
          state: 'live',
          lotSz: '0.00000001',
          minSz: '0.00001',
          tickSz: '0.1',
        },
      ]),
    'www.okx.com/api/v5/market/tickers': () =>
      okx([{ instType: 'SPOT', instId: 'BTC-USDT', last: '50000', ts: String(T) }]),
    'www.okx.com/api/v5/account/config': () => okx([{ uid: '77', perm: 'read_only' }]),
    'www.okx.com/api/v5/account/balance': () =>
      okx([{ details: [{ ccy: 'BTC', eq: '0.2', availBal: '0.2', frozenBal: '0' }] }]),
    'www.okx.com/api/v5/asset/balances': () =>
      okx([
        { ccy: 'BTC', bal: '0.3', availBal: '0.3', frozenBal: '0' },
        { ccy: 'USDT', bal: '100', availBal: '100', frozenBal: '0' },
      ]),
    'www.okx.com/api/v5/asset/deposit-history': wrapped(
      inQuery('before', 'after', [
        { depId: 'd1', ccy: 'BTC', amt: '0.1', state: '2', ts: String(T) },
        { depId: 'd2', ccy: 'BTC', amt: '9', state: '0', ts: String(T) },
      ]),
      okx,
    ),
    'www.okx.com/api/v5/asset/withdrawal-history': wrapped(
      inQuery('before', 'after', [
        { wdId: 'w1', ccy: 'BTC', amt: '0.05', fee: '0.001', state: '2', ts: String(T) },
      ]),
      okx,
    ),
    'www.okx.com/api/v5/trade/fills-history': wrapped(
      inQuery('begin', 'end', [
        {
          instType: 'SPOT',
          instId: 'BTC-USDT',
          tradeId: 'b1',
          ordId: 'o1',
          side: 'buy',
          fillPx: '50000',
          fillSz: '0.01',
          fee: '-0.5',
          feeCcy: 'USDT',
          ts: String(T),
        },
      ]),
      okx,
    ),
  },
  bybit: {
    'api.bybit.com/v5/market/instruments-info': () =>
      bybit({
        category: 'spot',
        list: [
          {
            symbol: 'BTCUSDT',
            baseCoin: 'BTC',
            quoteCoin: 'USDT',
            status: 'Trading',
            lotSizeFilter: { basePrecision: '0.000001', quotePrecision: '0.00000001' },
            priceFilter: { tickSize: '0.01' },
          },
        ],
      }),
    'api.bybit.com/v5/market/tickers': () =>
      bybit({ category: 'spot', list: [{ symbol: 'BTCUSDT', lastPrice: '50000' }] }),
    'api.bybit.com/v5/user/query-api': () => bybit({ userID: 77, readOnly: 1, unified: 0, uta: 1 }),
    'api.bybit.com/v5/account/info': () => bybit({ unifiedMarginStatus: 6 }),
    'api.bybit.com/v5/account/wallet-balance': () =>
      bybit({
        list: [
          {
            accountType: 'UNIFIED',
            coin: [
              { coin: 'BTC', walletBalance: '0.2', locked: '0' },
              { coin: 'USDT', walletBalance: '100', locked: '0' },
            ],
          },
        ],
      }),
    'api.bybit.com/v5/asset/transfer/query-account-coins-balance': () =>
      bybit({
        accountType: 'FUND',
        balance: [{ coin: 'BTC', transferBalance: '0.3', walletBalance: '0.3' }],
      }),
    'api.bybit.com/v5/asset/deposit/query-record': wrapped(
      inQuery('startTime', 'endTime', [
        {
          id: 'd1',
          coin: 'BTC',
          chain: 'BTC',
          amount: '0.1',
          txID: 't1',
          status: 3,
          depositFee: '',
          successAt: String(T),
        },
      ]),
      (rows) => bybit({ rows }),
    ),
    'api.bybit.com/v5/asset/withdraw/query-record': wrapped(
      inQuery('startTime', 'endTime', [
        {
          withdrawId: 'w1',
          coin: 'BTC',
          chain: 'BTC',
          amount: '0.05',
          withdrawFee: '0.001',
          status: 'success',
          createTime: String(T),
        },
      ]),
      (rows) => bybit({ rows }),
    ),
    'api.bybit.com/v5/execution/list': wrapped(
      inQuery('startTime', 'endTime', [
        {
          symbol: 'BTCUSDT',
          orderId: 'o1',
          side: 'Buy',
          execId: 'b1',
          execPrice: '50000',
          execQty: '0.01',
          execValue: '500',
          execFee: '0.5',
          feeCoin: 'USDT',
          execType: 'Trade',
          execTime: String(T),
          isMaker: false,
        },
      ]),
      (list) => bybit({ category: 'spot', list }),
    ),
  },
  cryptocom: {
    'api.crypto.com/exchange/v1/public/get-instruments': () =>
      crypto({
        data: [
          {
            symbol: 'BTC_USDT',
            inst_type: 'CCY_PAIR',
            base_ccy: 'BTC',
            quote_ccy: 'USDT',
            price_tick_size: '0.01',
            qty_tick_size: '0.00001',
            tradable: true,
          },
        ],
      }),
    'api.crypto.com/exchange/v1/public/get-tickers': () =>
      crypto({ data: [{ i: 'BTC_USDT', a: '50000', t: T }] }),
    'api.crypto.com/exchange/v1/private/user-balance': () =>
      crypto({
        data: [
          {
            position_balances: [
              { instrument_name: 'BTC', quantity: '0.5', reserved_qty: '0' },
              { instrument_name: 'USDT', quantity: '100', reserved_qty: '0' },
            ],
          },
        ],
      }),
    'api.crypto.com/exchange/v1/private/get-deposit-history': ({ json }) => {
      const { start_ts, end_ts } = json.params as Record<string, unknown>;
      const row = { id: 'd1', currency: 'BTC', amount: 0.1, fee: 0, status: '1', create_time: T };
      return crypto({ deposit_list: during(start_ts, end_ts, [row]) });
    },
    'api.crypto.com/exchange/v1/private/get-withdrawal-history': ({ json }) => {
      const { start_ts, end_ts } = json.params as Record<string, unknown>;
      const row = {
        id: 'w1',
        client_wid: '',
        currency: 'BTC',
        amount: 0.05,
        fee: 0.001,
        status: '5',
        create_time: T,
      };
      return crypto({ withdrawal_list: during(start_ts, end_ts, [row]) });
    },
    'api.crypto.com/exchange/v1/private/get-trades': ({ json }) => {
      const { start_time, end_time } = json.params as Record<string, unknown>;
      const row = {
        side: 'BUY',
        instrument_name: 'BTC_USDT',
        fees: '-0.5',
        fee_instrument_name: 'USDT',
        trade_id: 'b1',
        order_id: 'o1',
        create_time: T,
        traded_price: '50000',
        traded_quantity: '0.01',
      };
      return crypto({ data: during(start_time, end_time, [row]) });
    },
  },
  blockchaincom: {
    'api.blockchain.com/v3/exchange/symbols': () => ({
      'BTC-USDT': {
        base_currency: 'BTC',
        base_currency_scale: 8,
        counter_currency: 'USDT',
        counter_currency_scale: 2,
        min_price_increment: 10,
        min_price_increment_scale: 0,
        min_order_size: 50,
        min_order_size_scale: 2,
        max_order_size: 0,
        max_order_size_scale: 8,
        lot_size: 5,
        lot_size_scale: 2,
        status: 'open',
        id: 1,
      },
    }),
    'api.blockchain.com/v3/exchange/tickers': () => [
      { symbol: 'BTC-USDT', last_trade_price: 50000, price_24h: 50000, volume_24h: 1 },
    ],
    'api.blockchain.com/v3/exchange/accounts': () => ({
      primary: [
        { currency: 'BTC', balance: 0.5, available: 0.5 },
        { currency: 'USDT', balance: 100, available: 100 },
      ],
    }),
    'api.blockchain.com/v3/exchange/deposits': inQuery('from', 'to', [
      { depositId: 'd1', amount: 0.1, currency: 'BTC', state: 'COMPLETED', timestamp: T },
    ]),
    'api.blockchain.com/v3/exchange/withdrawals': inQuery('from', 'to', [
      {
        withdrawalId: 'w1',
        amount: 0.05,
        fee: 0.001,
        currency: 'BTC',
        state: 'COMPLETED',
        timestamp: T,
      },
    ]),
    'api.blockchain.com/v3/exchange/fills': ({ query }) =>
      T <= Number(query.get('to'))
        ? [
            {
              exOrdId: 1,
              tradeId: 'b1',
              execId: 2,
              side: 'BUY',
              symbol: 'BTC-USDT',
              price: 50000,
              qty: 0.01,
              fee: 0.5,
              timestamp: T,
            },
          ]
        : [],
  },
  bitvavo: {
    'api.bitvavo.com/v2/markets': () => [
      {
        market: 'BTC-USDT',
        status: 'trading',
        base: 'BTC',
        quote: 'USDT',
        tickSize: '1.00',
        quantityDecimals: '8',
        notionalDecimals: '2',
      },
      { market: 'BTC-XYZ', status: 'trading', base: 'BTC', quote: 'XYZ', tickSize: '1.00' },
    ],
    'api.bitvavo.com/v2/ticker/24h': () => [{ market: 'BTC-USDT', last: '50000', timestamp: T }],
    'api.bitvavo.com/v2/balance': () => [
      { symbol: 'BTC', available: '0.4', inOrder: '0.1' },
      { symbol: 'USDT', available: '100', inOrder: '0' },
    ],
    'api.bitvavo.com/v2/depositHistory': inQuery('start', 'end', [
      { timestamp: T, symbol: 'BTC', amount: '0.1', fee: '0', status: 'completed', txId: 'd1' },
    ]),
    'api.bitvavo.com/v2/withdrawalHistory': inQuery('start', 'end', [
      {
        timestamp: T,
        symbol: 'BTC',
        amount: '0.05',
        fee: '0.001',
        status: 'completed',
        txId: 'w1',
        address: 'made-up',
      },
    ]),
    'api.bitvavo.com/v2/trades': inQuery('start', 'end', [
      {
        id: 'b1',
        orderId: 'o1',
        timestamp: T,
        market: 'BTC-USDT',
        side: 'buy',
        amount: '0.01',
        price: '50000',
        taker: true,
        fee: '0.5',
        feeCurrency: 'USDT',
        settled: true,
      },
    ]),
  },
  bitfinex: {
    'api-pub.bitfinex.com/v2/conf/pub:info:pair,pub:info:pair:futures,pub:list:pair:securities,pub:list:pair:margin':
      () => [
        [['BTCUST', [null, null, null, '0.00004', '2000.0', null, null, null, null, null, null]]],
        [],
        [],
        [],
      ],
    'api-pub.bitfinex.com/v2/tickers': () => [
      ['tBTCUST', 50000, 1, 50000, 1, 0, 0, 50000, 1, 50000, 50000],
    ],
    'api.bitfinex.com/v2/auth/r/permissions': () => [
      ['account', 1, 0],
      ['orders', 1, 0],
    ],
    'api.bitfinex.com/v2/auth/r/info/user': () => [77, 'made-up@example.com'],
    'api.bitfinex.com/v2/auth/r/wallets': () => [
      ['exchange', 'BTC', 0.2, 0, 0.2],
      ['funding', 'BTC', 0.3, 0, 0.3],
      ['margin', 'UST', 100, 0, 100],
    ],
    'api.bitfinex.com/v2/auth/r/movements/hist': ({ json }) => {
      const move = (id: number, amount: number, fee: number) => {
        const row: unknown[] = Array.from({ length: 22 }, () => null);
        return Object.assign(row, {
          0: id,
          1: 'BTC',
          2: 'BITCOIN',
          5: T,
          6: T,
          9: 'COMPLETED',
          12: amount,
          13: fee,
        });
      };
      return during(json.start, json.end, [move(1, 0.1, 0), move(2, -0.05, -0.001)]);
    },
    'api.bitfinex.com/v2/auth/r/trades/hist': ({ json }) =>
      during(json.start, json.end, [
        [3, 'tBTCUST', T, 9, 0.01, 50000, 'EXCHANGE LIMIT', 50000, 1, -0.5, 'UST', 0],
      ]),
  },
  gate: {
    'api.gateio.ws/api/v4/spot/currency_pairs': () => [
      {
        id: 'BTC_USDT',
        base: 'BTC',
        quote: 'USDT',
        fee: '0.2',
        amount_precision: 6,
        precision: 1,
        trade_status: 'tradable',
      },
    ],
    'api.gateio.ws/api/v4/margin/currency_pairs': () => [],
    'api.gateio.ws/api/v4/spot/tickers': () => [{ currency_pair: 'BTC_USDT', last: '50000' }],
    'api.gateio.ws/api/v4/account/detail': () => ({ user_id: 77, key: { mode: 1 } }),
    'api.gateio.ws/api/v4/spot/accounts': () => [
      { currency: 'BTC', available: '0.4', locked: '0.1' },
      { currency: 'USDT', available: '100', locked: '0' },
    ],
    'api.gateio.ws/api/v4/wallet/deposits': inQuery(
      'from',
      'to',
      [{ id: 'd1', currency: 'BTC', amount: '0.1', status: 'DONE', timestamp: String(T / 1000) }],
      1000,
    ),
    // The amount has the fee in it.
    'api.gateio.ws/api/v4/wallet/withdrawals': inQuery(
      'from',
      'to',
      [
        {
          id: 'w1',
          currency: 'BTC',
          amount: '0.051',
          fee: '0.001',
          status: 'DONE',
          timestamp: String(T / 1000),
        },
      ],
      1000,
    ),
    'api.gateio.ws/api/v4/spot/my_trades': inQuery(
      'from',
      'to',
      [
        {
          id: 'b1',
          create_time: String(T / 1000),
          create_time_ms: `${T}.000000`,
          currency_pair: 'BTC_USDT',
          side: 'buy',
          role: 'taker',
          amount: '0.01',
          price: '50000',
          order_id: 'o1',
          fee: '0.5',
          fee_currency: 'USDT',
          point_fee: '0',
          gt_fee: '0',
        },
      ],
      1000,
    ),
  },
  bitget: {
    'api.bitget.com/api/v2/spot/public/symbols': () =>
      bitget([
        {
          symbol: 'BTCUSDT',
          baseCoin: 'BTC',
          quoteCoin: 'USDT',
          pricePrecision: '2',
          quantityPrecision: '6',
          quotePrecision: '6',
          status: 'online',
        },
      ]),
    'api.bitget.com/api/v3/market/instruments': () => bitget([]),
    'api.bitget.com/api/v3/account/settings': () =>
      Response.json({ code: '40084', msg: 'not a unified account' }, { status: 400 }),
    'api.bitget.com/api/v2/margin/currencies': () => bitget([]),
    'api.bitget.com/api/v2/spot/market/tickers': () =>
      bitget([{ symbol: 'BTCUSDT', lastPr: '50000', ts: String(T) }]),
    'api.bitget.com/api/v2/spot/account/assets': () =>
      bitget([
        { coin: 'BTC', available: '0.4', frozen: '0.1', locked: '0' },
        { coin: 'USDT', available: '100', frozen: '0', locked: '0' },
      ]),
    'api.bitget.com/api/v2/spot/wallet/deposit-records': wrapped(
      inQuery('startTime', 'endTime', [
        {
          orderId: 'd1',
          coin: 'BTC',
          type: 'deposit',
          size: '0.1',
          status: 'success',
          cTime: String(T),
        },
      ]),
      bitget,
    ),
    // The amount has the fee in it.
    'api.bitget.com/api/v2/spot/wallet/withdrawal-records': wrapped(
      inQuery('startTime', 'endTime', [
        {
          orderId: 'w1',
          coin: 'BTC',
          type: 'withdraw',
          size: '0.051',
          fee: '-0.001',
          status: 'success',
          cTime: String(T),
        },
      ]),
      bitget,
    ),
    'api.bitget.com/api/v2/spot/trade/fills': wrapped(
      inQuery('startTime', 'endTime', [
        {
          symbol: 'BTCUSDT',
          orderId: 'o1',
          tradeId: 'b1',
          side: 'buy',
          priceAvg: '50000',
          size: '0.01',
          amount: '500',
          feeDetail: { deduction: 'no', feeCoin: 'USDT', totalFee: '-0.5' },
          cTime: String(T),
        },
      ]),
      bitget,
    ),
  },
  mexc: {
    'api.mexc.com/api/v1/contract/detail': () => ({ success: true, code: 0, data: [] }),
    'api.mexc.com/api/v3/exchangeInfo': () => ({
      symbols: [
        {
          symbol: 'BTCUSDT',
          status: '1',
          baseAsset: 'BTC',
          baseAssetPrecision: '6',
          quoteAsset: 'USDT',
          quoteAssetPrecision: '2',
          isSpotTradingAllowed: true,
          permissions: ['SPOT'],
          baseSizePrecision: '0.000001',
          quoteAmountPrecision: '5',
          quotePrecision: '2',
        },
      ],
    }),
    'api.mexc.com/api/v3/ticker/24hr': () => [
      { symbol: 'BTCUSDT', lastPrice: '50000', closeTime: T },
      { symbol: 'ETHUSDT', lastPrice: '1', closeTime: T },
    ],
    'api.mexc.com/api/v3/account': () => ({
      balances: [
        { asset: 'BTC', free: '0.5', locked: '0' },
        { asset: 'USDT', free: '100', locked: '0' },
      ],
    }),
    'api.mexc.com/api/v3/capital/deposit/hisrec': inQuery('startTime', 'endTime', [
      { amount: '0.1', coin: 'BTC', status: '5', txId: 'd1', insertTime: String(T) },
    ]),
    // The amount has the fee in it.
    'api.mexc.com/api/v3/capital/withdraw/history': inQuery('startTime', 'endTime', [
      {
        id: 'w1',
        coin: 'BTC',
        amount: '0.051',
        status: '7',
        transactionFee: '0.001',
        applyTime: String(T),
      },
    ]),
    'api.mexc.com/api/v3/myTrades': inQuery('startTime', 'endTime', [
      {
        symbol: 'BTCUSDT',
        id: 'b1',
        orderId: 'o1',
        price: '50000',
        qty: '0.01',
        quoteQty: '500',
        commission: '0.5',
        commissionAsset: 'USDT',
        time: String(T),
        isBuyer: true,
        isMaker: false,
      },
    ]),
  },
  coinmate: {
    'coinmate.io/api/tradingPairs': () =>
      coinmate([
        {
          name: 'BTC_USDT',
          firstCurrency: 'BTC',
          secondCurrency: 'USDT',
          priceDecimals: 2,
          lotDecimals: 8,
          minAmount: 0.0002,
        },
      ]),
    'coinmate.io/api/tickerAll': () =>
      coinmate({ BTC_USDT: { last: '50000', timestamp: String(T / 1000) } }),
    'coinmate.io/api/balances': () =>
      coinmate({
        BTC: { currency: 'BTC', balance: 0.5, reserved: 0, available: 0.5 },
        USDT: { currency: 'USDT', balance: 100, reserved: 0, available: 100 },
      }),
    'coinmate.io/api/transferHistory': ({ body }) => {
      const row = (more: object) => ({
        timestamp: T,
        amountCurrency: 'BTC',
        transferStatus: 'COMPLETED',
        ...more,
      });
      return coinmate(
        during(body.get('timestampFrom'), body.get('timestampTo'), [
          row({ transactionId: 1, amount: 0.1, fee: 0, transferType: 'DEPOSIT' }),
          row({ transactionId: 2, amount: 0.05, fee: 0.001, transferType: 'WITHDRAWAL' }),
        ]),
      );
    },
    'coinmate.io/api/tradeHistory': ({ body }) =>
      coinmate(
        during(body.get('timestampFrom'), body.get('timestampTo'), [
          {
            transactionId: 3,
            createdTimestamp: T,
            currencyPair: 'BTC_USDT',
            type: 'BUY',
            orderId: 9,
            amount: 0.01,
            price: 50000,
            fee: 0.5,
          },
        ]),
      ),
  },
  poloniex: {
    'api.poloniex.com/v3/market/allInstruments': () => ({ code: 200, msg: '', data: [] }),
    'api.poloniex.com/markets': () => [
      {
        symbol: 'BTC_USDT',
        baseCurrencyName: 'BTC',
        quoteCurrencyName: 'USDT',
        state: 'NORMAL',
        tradableStartTime: 1_659_018_816_626,
        symbolTradeLimit: { symbol: 'BTC_USDT', priceScale: 2, quantityScale: 6, amountScale: 2 },
      },
    ],
    'api.poloniex.com/markets/ticker24h': () => [
      { symbol: 'BTC_USDT', open: '50000', close: '50000', ts: String(T) },
    ],
    'api.poloniex.com/accounts/balances': () => [
      {
        accountId: '7',
        accountType: 'SPOT',
        balances: [
          { currency: 'BTC', available: '0.5', hold: '0' },
          { currency: 'USDT', available: '100', hold: '0' },
        ],
      },
    ],
    // The amount of a withdrawal has the fee in it.
    'api.poloniex.com/wallets/activity': ({ query }) => {
      const at = { currency: 'BTC', status: 'COMPLETED', timestamp: T / 1000 };
      const inside = (row: Row) => during(query.get('start'), query.get('end'), [row], 1000);
      return {
        deposits: inside({ ...at, depositNumber: 1, amount: '0.1' }),
        withdrawals: inside({ ...at, withdrawalRequestsId: 2, amount: '0.051', fee: '0.001' }),
      };
    },
    'api.poloniex.com/trades': inQuery('startTime', 'endTime', [
      {
        id: 'b1',
        symbol: 'BTC_USDT',
        accountType: 'SPOT',
        orderId: 'o1',
        side: 'BUY',
        type: 'LIMIT',
        matchRole: 'TAKER',
        createTime: T,
        price: '50000',
        quantity: '0.01',
        amount: '500',
        feeCurrency: 'USDT',
        feeAmount: '0.5',
      },
    ]),
  },
};

const PEM = generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' });
const credentials = {
  apiKey: 'made-up-key',
  secret: btoa('made-up-secret'),
  password: 'made-up',
  uid: '7',
  // As a form field gives it: without its line breaks.
  privateKey: String(PEM).replaceAll('\n', ''),
};

const connectorOf = (id: string): Connector => {
  const found = exchanges.find((e) => e.id === id);
  if (found === undefined) throw new Error(`No exchange: ${id}`);
  return found;
};
const contextFor = (id: string, more: Routes = {}) => {
  const internet = fakeInternet({ ...kraken, ...STORIES[id], ...more });
  return { context: contextWith(internet.fetch, { credentials }), asked: internet.asked };
};

it('has a story for every exchange', () => {
  expect(Object.keys(STORIES).sort()).toEqual(exchanges.map((e) => e.id).sort());
});

describe.each(exchanges.map((e) => [e.name, e] as const))('%s', (_, connector) => {
  it('reads what is held now', async () => {
    const [account] = await connector.readNow(contextFor(connector.id).context);
    expect(
      account?.data.holdings?.items.map((h) => [h.instrument.symbol, h.quantity, h.value]).sort(),
    ).toEqual([
      ['BTC', '0.5', 2_000_000],
      ['USDT', '100', 8_000],
    ]);
    expect(account?.institution).toBe(connector.id);
  });

  it('reads the history once', async () => {
    const { context } = contextFor(connector.id);
    const { orders, cashFlows, cursor } = await readAllHistory(connector, context);
    expect(orders.map((o) => [o.side, o.instrument.symbol, o.quantity, o.total])).toEqual([
      ['sell', 'USDT', '500.5', 40_040],
      ['buy', 'BTC', '0.01', 40_040],
    ]);
    expect(cashFlows.map((f) => [f.kind, f.date, f.amount]).sort()).toEqual(
      connector.id === 'revolutx'
        ? []
        : [
            ['fee', '2026-12-01', -4_000],
            ['transfer_in', '2026-12-01', 400_000],
            ['transfer_out', '2026-12-01', -200_000],
          ],
    );
    const again = await readAllHistory(connector, { ...context, cursor });
    expect(again.orders.map((o) => o.ref)).toEqual(orders.map((o) => o.ref));
    expect(again.cashFlows.map((f) => f.ref)).toEqual(cashFlows.map((f) => f.ref));
  });
});

const failWith = (status: number, body: unknown) => () => Response.json(body, { status });

describe('a key', () => {
  const tooMuch: Record<string, Routes> = {
    okx: {
      'www.okx.com/api/v5/account/config': () => okx([{ uid: '7', perm: 'read_only,trade' }]),
    },
    bybit: {
      'api.bybit.com/v5/user/query-api': () => bybit({ userID: 7, readOnly: 0 }),
    },
    bitfinex: {
      'api.bitfinex.com/v2/auth/r/permissions': () => [
        ['orders', 1, 1],
        ['wallets', 1, 0],
      ],
    },
  };

  it.each(Object.entries(tooMuch))(
    'is refused when it can do more than read: %s',
    async (id, more) => {
      await expect(connectorOf(id).readNow(contextFor(id, more).context)).rejects.toMatchObject({
        problem: 'key_too_powerful',
      });
    },
  );

  it('that is wrong is named, without what the exchange said', async () => {
    const { context } = contextFor('bitstamp', {
      'www.bitstamp.net/api/v2/account_balances/': failWith(403, {
        status: 'error',
        reason: 'Missing key made-up-key',
        code: 'API0001',
      }),
    });
    const problem = await connectorOf('bitstamp')
      .readNow(context)
      .catch((err: unknown) => err);
    expect(problem).toMatchObject({ problem: 'key_refused' });
    expect(String(problem)).not.toContain('made-up-key');
  });

  it('in PEM form gets its line breaks back', () => {
    expect(restorePem(String(PEM).replaceAll('\n', ''))).toBe(PEM);
    expect(restorePem(String(PEM).replaceAll('\n', '\\n'))).toBe(PEM);
    expect(restorePem('made-up')).toBe('made-up');
  });
});

describe('a long history', () => {
  const connector = connectorOf('cryptocom');
  const trades = 'api.crypto.com/exchange/v1/private/get-trades';
  const inMs = (value: unknown) => Number(String(value).slice(0, 13));
  const trade = (n: number, at: number, more: Row = {}) => ({
    trade_id: `t${n}`,
    order_id: `o${n}`,
    side: 'BUY',
    instrument_name: 'BTC_USDT',
    traded_price: '50000',
    traded_quantity: '0.01',
    fees: '-0.5',
    fee_instrument_name: 'USDT',
    create_time: at,
    ...more,
  });
  /** The newest hundred of a period, as the exchange gives them. */
  const answering =
    (rows: ReturnType<typeof trade>[]) =>
    ({ json }: Asked) => {
      const { start_time: from, end_time: to } = json['params'] as Record<string, unknown>;
      const found = rows.filter((r) => inMs(from) <= r.create_time && r.create_time <= inMs(to));
      return crypto({ data: found.slice(-100) });
    };
  const ACCOUNT = { readTo: T - 1000, walk: null, pairs: [] };

  it('asks again in halves when an answer is full', async () => {
    const rows = Array.from({ length: 250 }, (_, n) => trade(n, T + n * 60_000));
    const { context } = contextFor('cryptocom', { [trades]: answering(rows) });
    const { orders } = await readAllHistory(connector, { ...context, cursor: ACCOUNT });
    expect(new Set(orders.map((o) => o.ref)).size).toBe(500);
  });

  it('stops when the exchange does not keep to the period', async () => {
    const rows = Array.from({ length: 100 }, (_, n) => trade(n, T));
    const { context } = contextFor('cryptocom', { [trades]: () => crypto({ data: rows }) });
    await expect(readAllHistory(connector, { ...context, cursor: ACCOUNT })).rejects.toMatchObject({
      problem: 'unexpected',
    });
  });

  it('comes in parts, and later reads only look back a month', async () => {
    const { context, asked } = contextFor('cryptocom');
    const first = await connector.readHistory?.(context);
    expect(first?.more).toBe(true);
    const { cursor } = await readAllHistory(connector, context);
    expect(cursor).toEqual({ readTo: context.now.getTime(), walk: null, pairs: [] });
    asked.length = 0;
    await readAllHistory(connector, { ...context, cursor });
    expect(asked.filter((a) => a.path === trades)).toHaveLength(30);
  });

  it('adds a fee in a third coin at the price of that hour', async () => {
    const instruments = 'api.crypto.com/exchange/v1/public/get-instruments';
    const { result } = STORIES['cryptocom']?.[instruments]?.({} as Asked) as {
      result: { data: object[] };
    };
    const market = (base: string) => ({
      ...result.data[0],
      symbol: `${base}_USD`,
      base_ccy: base,
      quote_ccy: 'USD',
    });
    const row = trade(1, T, {
      instrument_name: 'BTC_USD',
      fees: '-10',
      fee_instrument_name: 'CRO',
    });
    const { context } = contextFor('cryptocom', {
      [instruments]: () => crypto({ data: [market('BTC'), market('CRO')] }),
      [trades]: answering([row]),
      'api.crypto.com/exchange/v1/public/get-candlestick': () =>
        crypto({ data: [{ t: T, o: '0.5', h: '1', l: '0.1', c: '0.9', v: '7' }] }),
      [`${KRAKEN}/AssetPairs`]: () =>
        ok({ ZUSDZGBP: { altname: 'USDTGBP', base: 'ZUSD', quote: 'ZGBP' } }),
    });
    const { orders } = await readAllHistory(connector, { ...context, cursor: ACCOUNT });
    // 500 dollars and 10 coins of 50 cents, at 80p to the dollar.
    expect(orders.map((o) => [o.side, o.quantity, o.total, o.fees])).toEqual([
      ['buy', '0.01', 40_400, 400],
    ]);
  });

  it('leaves out rebates and orders that were not filled', async () => {
    const rows = [trade(1, T, { fees: '0.5' }), trade(2, T, { traded_quantity: '0' })];
    const { context } = contextFor('cryptocom', { [trades]: answering(rows) });
    const { orders } = await readAllHistory(connector, { ...context, cursor: ACCOUNT });
    expect(orders.map((o) => [o.ref, o.quantity])).toEqual([
      ['trade:BTC/USDT:t1:sell', '500'],
      ['trade:BTC/USDT:t1:buy', '0.01'],
    ]);
  });
});

it('asks later only for the pairs of coins that are held or were traded', async () => {
  const connector = connectorOf('mexc');
  const other = { symbol: 'XRPUSDT', status: '1', baseAsset: 'XRP', quoteAsset: 'USDT' };
  const info = 'api.mexc.com/api/v3/exchangeInfo';
  const { symbols } = STORIES['mexc']?.[info]?.({} as Asked) as { symbols: object[] };
  const [bitcoin] = symbols;
  const { context, asked } = contextFor('mexc', {
    [info]: () => ({ symbols: [bitcoin, { ...bitcoin, ...other }] }),
  });
  const pairs = () =>
    new Set(asked.filter((a) => a.path.endsWith('/myTrades')).map((a) => a.query.get('symbol')));
  const { cursor } = await readAllHistory(connector, context);
  expect([...pairs()]).toEqual(['BTCUSDT', 'XRPUSDT']);
  expect(cursor).toMatchObject({ pairs: ['BTC/USDT'] });
  asked.length = 0;
  await readAllHistory(connector, { ...context, cursor });
  expect([...pairs()]).toEqual(['BTCUSDT']);
});
