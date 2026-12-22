import type { CashFlowKind } from '@finance/core';
import { createHmac } from 'node:crypto';
import { z } from 'zod';
import {
  cryptoAccount,
  isCurrency,
  movedFlow,
  tradeOrders,
  valuedFlow,
  type Balance,
  type PoundsAt,
  type Side,
} from './crypto';
import { readAnswer, send, type Answer } from './http';
import { krakenMarket } from './kraken-market';
import { Decimal, isZero, negated, POUNDS } from './numbers';
import { pastPrices } from './pound-price';
import {
  ConnectorError,
  type Connector,
  type HistoryContext,
  type HistoryPart,
  type ProviderAccount,
  type ProviderCashFlow,
  type ProviderOrder,
  type ReadContext,
} from './types';

/*
 * Binance's spot and wallet API (https://developers.binance.com). Binance has almost no pairs in
 * pounds, so coins are priced in dollars there and Kraken's public prices turn those into pounds.
 */

const ORIGIN = 'https://api.binance.com';
const ID = 'binance';
const NAME = 'Binance';
const DAY = 86_400_000;

export const binanceSignature = (secret: string, query: string): string =>
  createHmac('sha256', secret).update(query).digest('hex');

const Problem = z.object({ code: z.number() });

function problemOf({ status, body }: Answer): ConnectorError {
  const read = Problem.safeParse(body);
  const code = read.success ? read.data.code : null;
  if (code === -2014 || code === -2015 || code === -1022 || status === 401) {
    return new ConnectorError('key_refused', `${NAME} refused the key (${code ?? status})`);
  }
  // 403 is its firewall, which also answers when there are too many requests.
  if (code === -1003 || status === 403)
    return new ConnectorError('busy', `${NAME} blocks requests`);
  return new ConnectorError('unexpected', `${NAME} answered ${status} (${code ?? 'no code'})`);
}

type Params = Record<string, string | number>;

async function call(
  context: ReadContext,
  path: string,
  params: Params = {},
  method: 'GET' | 'POST' = 'GET',
): Promise<unknown> {
  const { key = '', secret = '' } = context.credentials;
  const signed = { ...params, recvWindow: 10_000, timestamp: Date.now() };
  const query = new URLSearchParams(
    Object.entries(signed).map(([name, value]) => [name, String(value)]),
  ).toString();
  const answer = await send(
    context,
    NAME,
    `${ORIGIN}${path}?${query}&signature=${binanceSignature(secret, query)}`,
    { method, headers: { 'X-MBX-APIKEY': key } },
  );
  if (answer.status !== 200) throw problemOf(answer);
  return answer.body;
}

/** For services that an account may not have (Earn, payments): null when Binance refuses. */
async function callIfOffered(...args: Parameters<typeof call>): Promise<unknown> {
  try {
    return await call(...args);
  } catch (err) {
    const refused =
      err instanceof ConnectorError &&
      (err.problem === 'unexpected' || err.problem === 'key_refused');
    if (refused) return null;
    throw err;
  }
}

async function publicCall(context: ReadContext, path: string): Promise<unknown> {
  const answer = await send(context, NAME, `${ORIGIN}${path}`);
  if (answer.status !== 200) throw problemOf(answer);
  return answer.body;
}

const KeyRights = z.record(z.string(), z.unknown());
/** Every right is a switch named `enable…` or `permits…`: only the reading ones may be on. */
const canDoMore = (rights: z.infer<typeof KeyRights>) =>
  Object.entries(rights).some(
    ([name, on]) =>
      on === true && /^(enable|permits)/.test(name) && !/^enableReading$|ReadOnly$/.test(name),
  );

const Account = z.object({
  uid: z.union([z.string(), z.number()]).nullish(),
  balances: z.array(z.object({ asset: z.string(), free: Decimal, locked: Decimal })),
});
const Funding = z.array(
  z.object({ asset: z.string(), free: Decimal, locked: Decimal, freeze: Decimal }),
);
const Flexible = z.object({ rows: z.array(z.object({ asset: z.string(), totalAmount: Decimal })) });
const Locked = z.object({ rows: z.array(z.object({ asset: z.string(), amount: Decimal })) });
const Tickers = z.array(z.object({ symbol: z.string(), price: Decimal }));

const EARN_PAGE = 100;

async function earnRows<T>(
  context: ReadContext,
  kind: 'flexible' | 'locked',
  schema: z.ZodType<{ rows: T[] }>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let current = 1; ; current += 1) {
    const params = { current, size: EARN_PAGE };
    const body = await callIfOffered(context, `/sapi/v1/simple-earn/${kind}/position`, params);
    if (body === null) return rows;
    const page = readAnswer(schema, body, `${kind} earn`).rows;
    rows.push(...page);
    if (page.length < EARN_PAGE) return rows;
  }
}

async function readNow(context: ReadContext): Promise<ProviderAccount[]> {
  const rights = readAnswer(
    KeyRights,
    await call(context, '/sapi/v1/account/apiRestrictions'),
    'key',
  );
  if (canDoMore(rights)) {
    throw new ConnectorError('key_too_powerful', `The ${NAME} key can do more than read`);
  }
  if (rights.enableReading !== true) {
    throw new ConnectorError('key_lacks_access', `The ${NAME} key cannot read`);
  }
  const account = readAnswer(
    Account,
    await call(context, '/api/v3/account', { omitZeroBalances: 'true' }),
    'account',
  );
  const flexible = await earnRows(context, 'flexible', Flexible);
  const locked = await earnRows(context, 'locked', Locked);
  const fundingBody = await callIfOffered(context, '/sapi/v1/asset/get-funding-asset', {}, 'POST');
  const funding = fundingBody === null ? [] : readAnswer(Funding, fundingBody, 'funding');

  // Without the status, a pair that closed years ago answers with its last price.
  const tickers = readAnswer(
    Tickers,
    await publicCall(context, '/api/v3/ticker/price?symbolStatus=TRADING'),
    'prices',
  );
  const prices = new Map(tickers.map((t) => [t.symbol, t.price]));
  const elsewhere = krakenMarket(context);
  const pair = async (base: string, quote: string) =>
    prices.get(base + quote) ?? (await elsewhere.now(base, quote));

  // Flexible Earn is also in the spot balances, as LDBTC for BTC.
  const earning = new Set(flexible.map((row) => `LD${row.asset}`));
  const spot = account.balances.filter((b) => !earning.has(b.asset));
  const isPriced = (asset: string) =>
    ['USDT', 'USDC', 'BTC'].some((quote) => prices.has(asset + quote)) || asset === 'USDT';
  const plainAsset = (asset: string) =>
    asset.startsWith('LD') && !isPriced(asset) && isPriced(asset.slice(2)) ? asset.slice(2) : asset;

  const balances: Balance[] = [
    ...spot.flatMap(({ asset, free, locked: held }) => [
      { asset: plainAsset(asset), quantity: free },
      { asset: plainAsset(asset), quantity: held },
    ]),
    ...funding.flatMap(({ asset, free, locked: held, freeze }) =>
      [free, held, freeze].map((quantity) => ({ asset, quantity })),
    ),
    ...flexible.map((row) => ({ asset: row.asset, quantity: row.totalAmount })),
    ...locked.map((row) => ({ asset: row.asset, quantity: row.amount })),
  ];
  return [
    {
      externalId: account.uid == null ? 'main' : String(account.uid),
      name: NAME,
      institution: ID,
      data: await cryptoAccount(ID, balances, pair, context.now),
    },
  ];
}

/* History. Each list has its own limits, so they are read one after the other. */

const STEPS = ['transfers', 'fiat', 'payments', 'p2p', 'converts', 'trades'] as const;
type Step = (typeof STEPS)[number];

/**
 * `readTo`: everything up to this moment was read once. `walk` is a read under way: its step, and
 * the moment (or the number of the pair, for trades) where that step goes on. `lastTrade` holds the
 * newest trade of each pair that was ever traded.
 */
const Cursor = z.object({
  readTo: z.number().nullable(),
  walk: z.object({ top: z.number(), step: z.enum(STEPS), at: z.number() }).nullable(),
  lastTrade: z.record(z.string(), z.number()),
});
type Cursor = z.infer<typeof Cursor>;

/** Binance opened in July 2017, Convert came in 2020. */
const OPENED = Date.UTC(2017, 6, 1);
const CONVERT_OPENED = Date.UTC(2020, 0, 1);
/** Looks this far back again: a transfer can take days to complete. */
const OVERLAP = 7 * DAY;
const P2P_KEPT = 179 * DAY;

interface Found {
  orders: ProviderOrder[];
  cashFlows: ProviderCashFlow[];
}

interface StepRun {
  context: HistoryContext;
  cursor: Cursor;
  /** From where new things are looked for. */
  from: number;
  top: number;
  at: number;
  found: Found;
  poundsAt: PoundsAt;
}

/** Runs one part of a step. Returns where it goes on, or null when it is done. */
type RunStep = (run: StepRun) => Promise<number | null>;

/** Calls `read` for up to `count` windows of `days` from `run.at` (or `start`) to the top. */
async function windows(
  run: StepRun,
  options: { start: number; days: number; count: number; pauseMs: number },
  read: (startTime: number, endTime: number) => Promise<void>,
): Promise<number | null> {
  let at = Math.max(run.at, options.start);
  for (let i = 0; i < options.count && at < run.top; i += 1) {
    const end = Math.min(at + options.days * DAY - 1, run.top);
    await run.context.wait(options.pauseMs);
    await read(at, end);
    at = end + 1;
  }
  return at < run.top ? at : null;
}

async function addFlow(
  { found, poundsAt }: StepRun,
  flow: { ref: string; kind: CashFlowKind; at: Date } & Balance,
): Promise<void> {
  found.cashFlows.push(...(await valuedFlow(flow, poundsAt)));
}

const side = (asset: string, quantity: string, fee = '0'): Side => ({ asset, quantity, fee });

const Deposits = z.array(
  z.object({
    id: z.union([z.string(), z.number()]).nullish(),
    txId: z.string().nullish(),
    coin: z.string(),
    amount: Decimal,
    status: z.number(),
    insertTime: z.number(),
  }),
);
const Withdrawals = z.array(
  z.object({
    id: z.string(),
    coin: z.string(),
    amount: Decimal,
    transactionFee: Decimal,
    status: z.number(),
    applyTime: z.string(),
  }),
);
const TRANSFER_PAGE = 1000;

const transfers: RunStep = (run) =>
  windows(run, { start: OPENED, days: 90, count: 5, pauseMs: 6500 }, async (startTime, endTime) => {
    const { context } = run;
    for (let offset = 0; ; offset += TRANSFER_PAGE) {
      const params = { startTime, endTime, limit: TRANSFER_PAGE, offset };
      const list = readAnswer(
        Deposits,
        await call(context, '/sapi/v1/capital/deposit/hisrec', params),
        'deposits',
      );
      for (const d of list) {
        // 1: done. 6: credited, not yet free to withdraw.
        if (d.status !== 1 && d.status !== 6) continue;
        const ref = `deposit:${d.id ?? d.txId ?? `${d.coin}:${d.insertTime}`}`;
        const kind = movedFlow(d.coin, d.amount);
        const facts = { asset: d.coin, quantity: d.amount, at: new Date(d.insertTime) };
        await addFlow(run, { ref, kind, ...facts });
      }
      if (list.length < TRANSFER_PAGE) break;
    }
    for (let offset = 0; ; offset += TRANSFER_PAGE) {
      const params = { startTime, endTime, limit: TRANSFER_PAGE, offset };
      const list = readAnswer(
        Withdrawals,
        await call(context, '/sapi/v1/capital/withdraw/history', params),
        'withdrawals',
      );
      for (const w of list) {
        if (w.status !== 6) continue;
        // The time is in UTC, without saying so.
        const at = new Date(`${w.applyTime.replace(' ', 'T')}Z`);
        if (Number.isNaN(at.getTime())) continue;
        const quantity = negated(w.amount);
        const kind = movedFlow(w.coin, quantity);
        const ref = `withdrawal:${w.id}`;
        await addFlow(run, { ref, kind, asset: w.coin, quantity, at });
        const fee = {
          ref: `${ref}:fee`,
          kind: 'fee' as const,
          quantity: negated(w.transactionFee),
        };
        await addFlow(run, { ...fee, asset: w.coin, at });
      }
      if (list.length < TRANSFER_PAGE) break;
      await context.wait(6500);
    }
  });

const FIAT_PAGE = 500;
const rowsOf = <T extends z.ZodType>(row: T) => z.object({ data: z.array(row).nullish() });

/** Every row of one of the money lists, page by page; none when the account does not have it. */
async function moneyRows<T>(
  run: StepRun,
  path: string,
  options: { transactionType: 0 | 1; pauseMs: number },
  schema: z.ZodType<{ data?: T[] | null | undefined }>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 1; ; page += 1) {
    await run.context.wait(options.pauseMs);
    const body = await callIfOffered(run.context, path, {
      transactionType: options.transactionType,
      beginTime: run.from,
      endTime: run.top,
      page,
      rows: FIAT_PAGE,
    });
    const found = body === null ? [] : (readAnswer(schema, body, 'money').data ?? []);
    rows.push(...found);
    if (found.length < FIAT_PAGE) return rows;
  }
}

const FiatOrders = rowsOf(
  z.object({
    orderNo: z.string(),
    fiatCurrency: z.string(),
    amount: Decimal,
    status: z.string(),
    createTime: z.number(),
  }),
);

/** Money sent to and from a bank. This list counts for half of a minute's requests. */
const fiat: RunStep = async (run) => {
  for (const transactionType of [0, 1] as const) {
    const options = { transactionType, pauseMs: 31_000 };
    for (const o of await moneyRows(run, '/sapi/v1/fiat/orders', options, FiatOrders)) {
      if (o.status !== 'Successful' && o.status !== 'Finished') continue;
      await addFlow(run, {
        ref: `fiat:${o.orderNo}`,
        kind: transactionType === 0 ? 'contribution' : 'withdrawal',
        asset: o.fiatCurrency,
        quantity: transactionType === 0 ? o.amount : negated(o.amount),
        at: new Date(o.createTime),
      });
    }
  }
  return null;
};

/** Coins paid for from outside: the money came in and bought them in one step, or the reverse. */
async function addOutsideTrade(
  run: StepRun,
  trade: { ref: string; buy: boolean; at: Date; money: Balance; coins: Balance },
): Promise<void> {
  const { ref, buy, at, money, coins } = trade;
  const paid = side(money.asset, money.quantity);
  const got = side(coins.asset, coins.quantity);
  const sides = buy ? { out: paid, into: got } : { out: got, into: paid };
  run.found.orders.push(...(await tradeOrders({ ref, at, ...sides }, run.poundsAt)));
  await addFlow(run, {
    ref,
    kind: buy ? 'contribution' : 'withdrawal',
    asset: money.asset,
    quantity: buy ? money.quantity : negated(money.quantity),
    at,
  });
}

const Payments = rowsOf(
  z.object({
    orderNo: z.string(),
    sourceAmount: Decimal,
    fiatCurrency: z.string(),
    obtainAmount: Decimal,
    cryptoCurrency: z.string(),
    status: z.string(),
    paymentMethod: z.string().nullish(),
    createTime: z.number(),
  }),
);

/** Coins bought with a card or from the cash balance, and sold back. */
const payments: RunStep = async (run) => {
  for (const transactionType of [0, 1] as const) {
    const options = { transactionType, pauseMs: 1000 };
    for (const p of await moneyRows(run, '/sapi/v1/fiat/payments', options, Payments)) {
      if (p.status !== 'Completed') continue;
      const buy = transactionType === 0;
      const ref = `payment:${p.orderNo}`;
      const at = new Date(p.createTime);
      // A sale lists what was given (the coins) first.
      const [money, coins] = buy
        ? [p.sourceAmount, p.obtainAmount]
        : [p.obtainAmount, p.sourceAmount];
      if (buy && p.paymentMethod === 'Cash Balance') {
        const sides = { out: side(p.fiatCurrency, money), into: side(p.cryptoCurrency, coins) };
        run.found.orders.push(...(await tradeOrders({ ref, at, ...sides }, run.poundsAt)));
      } else {
        await addOutsideTrade(run, {
          ref,
          buy,
          at,
          money: { asset: p.fiatCurrency, quantity: money },
          coins: { asset: p.cryptoCurrency, quantity: coins },
        });
      }
    }
  }
  return null;
};

const P2pOrders = rowsOf(
  z.object({
    orderNumber: z.string(),
    tradeType: z.enum(['BUY', 'SELL']),
    asset: z.string(),
    fiat: z.string(),
    amount: Decimal,
    totalPrice: Decimal,
    orderStatus: z.string(),
    createTime: z.number(),
  }),
);

/** Coins bought from and sold to other people. Binance shows the last six months only. */
const p2p: RunStep = (run) => {
  const start = Math.max(run.from, run.top - P2P_KEPT);
  const options = { start, days: 30, count: 12, pauseMs: 1000 };
  return windows(run, options, async (startTimestamp, endTimestamp) => {
    for (const tradeType of ['BUY', 'SELL']) {
      for (let page = 1; ; page += 1) {
        const params = { tradeType, startTimestamp, endTimestamp, page, rows: 100 };
        const path = '/sapi/v1/c2c/orderMatch/listUserOrderHistory';
        const body = await callIfOffered(run.context, path, params);
        const list = body === null ? [] : (readAnswer(P2pOrders, body, 'p2p').data ?? []);
        for (const o of list) {
          if (o.orderStatus !== 'COMPLETED') continue;
          await addOutsideTrade(run, {
            ref: `p2p:${o.orderNumber}`,
            buy: o.tradeType === 'BUY',
            at: new Date(o.createTime),
            money: { asset: o.fiat, quantity: o.totalPrice },
            coins: { asset: o.asset, quantity: o.amount },
          });
        }
        if (list.length < 100) break;
      }
    }
  });
};

const Converts = z.object({
  list: z
    .array(
      z.object({
        orderId: z.union([z.string(), z.number()]),
        orderStatus: z.string(),
        fromAsset: z.string(),
        fromAmount: Decimal,
        toAsset: z.string(),
        toAmount: Decimal,
        createTime: z.number(),
      }),
    )
    .nullish(),
});

const converts: RunStep = (run) => {
  const options = { start: Math.max(run.from, CONVERT_OPENED), days: 30, count: 12, pauseMs: 1500 };
  return windows(run, options, async (startTime, endTime) => {
    const params = { startTime, endTime, limit: 1000 };
    const body = await callIfOffered(run.context, '/sapi/v1/convert/tradeFlow', params);
    if (body === null) return;
    for (const c of readAnswer(Converts, body, 'converts').list ?? []) {
      if (c.orderStatus !== 'SUCCESS') continue;
      const sides = { out: side(c.fromAsset, c.fromAmount), into: side(c.toAsset, c.toAmount) };
      const facts = { ref: `convert:${c.orderId}`, at: new Date(c.createTime) };
      run.found.orders.push(...(await tradeOrders({ ...facts, ...sides }, run.poundsAt)));
    }
  });
};

const Symbols = z.object({
  symbols: z.array(z.object({ symbol: z.string(), baseAsset: z.string(), quoteAsset: z.string() })),
});
const Trades = z.array(
  z.object({
    id: z.number(),
    price: Decimal,
    qty: Decimal,
    quoteQty: Decimal,
    commission: Decimal,
    commissionAsset: z.string(),
    time: z.number(),
    isBuyer: z.boolean(),
  }),
);
/** What a person in the UK is likely to have paid with. */
const QUOTES = new Set([
  'GBP',
  'EUR',
  'USDT',
  'USDC',
  'BUSD',
  'FDUSD',
  'TUSD',
  'BTC',
  'ETH',
  'BNB',
]);
const TRADES_PAGE = 1000;
const PAIRS_PER_READ = 200;

/**
 * Trades are listed for one pair at a time, and no list says which pairs were used. So the first
 * read asks for every pair; later ones for the pairs used before and those of the coins held.
 */
const trades: RunStep = async (run) => {
  const { context, cursor } = run;
  const info = await publicCall(context, '/api/v3/exchangeInfo?showPermissionSets=false');
  const all = readAnswer(Symbols, info, 'pairs').symbols.filter((s) => QUOTES.has(s.quoteAsset));
  let wanted = all;
  if (cursor.readTo !== null) {
    const body = await call(context, '/api/v3/account', { omitZeroBalances: 'true' });
    const held = new Set(readAnswer(Account, body, 'account').balances.map((b) => b.asset));
    // Coins in flexible Earn are listed as LDBTC.
    for (const asset of [...held]) if (asset.startsWith('LD')) held.add(asset.slice(2));
    wanted = all.filter((s) => held.has(s.baseAsset) || cursor.lastTrade[s.symbol] !== undefined);
  }
  // In a fixed order, so a pair that Binance adds during a long read moves none of the others much.
  wanted.sort((a, b) => (a.symbol < b.symbol ? -1 : 1));

  for (const { symbol, baseAsset, quoteAsset } of wanted.slice(run.at, run.at + PAIRS_PER_READ)) {
    for (;;) {
      await context.wait(300);
      const last = cursor.lastTrade[symbol];
      const params = { symbol, limit: TRADES_PAGE, fromId: last === undefined ? 0 : last + 1 };
      const list = readAnswer(Trades, await call(context, '/api/v3/myTrades', params), 'trades');
      for (const t of list) {
        const feeIn = (asset: string) => (t.commissionAsset === asset ? t.commission : '0');
        const base = side(baseAsset, t.qty, t.isBuyer ? feeIn(baseAsset) : '0');
        const quote = side(quoteAsset, t.quoteQty, t.isBuyer ? '0' : feeIn(quoteAsset));
        const inPair = t.commissionAsset === (t.isBuyer ? baseAsset : quoteAsset);
        const trade = {
          ref: `trade:${symbol}:${t.id}`,
          at: new Date(t.time),
          ...(t.isBuyer ? { out: quote, into: base } : { out: base, into: quote }),
          ...(inPair || isZero(t.commission)
            ? {}
            : { otherFee: { asset: t.commissionAsset, quantity: t.commission } }),
        };
        run.found.orders.push(...(await tradeOrders(trade, run.poundsAt)));
        cursor.lastTrade[symbol] = Math.max(cursor.lastTrade[symbol] ?? 0, t.id);
      }
      if (list.length < TRADES_PAGE) break;
    }
  }
  const next = run.at + PAIRS_PER_READ;
  return next < wanted.length ? next : null;
};

const RUN: Record<Step, RunStep> = { transfers, fiat, payments, p2p, converts, trades };

const Klines = z.array(z.tuple([z.number(), Decimal]).rest(z.unknown()));

/** Prices of the past: the hour's opening price here, else a trade at Kraken. */
function pastMarket(context: ReadContext) {
  const elsewhere = krakenMarket(context);
  const readSymbols = async () => {
    const list = await publicCall(context, '/api/v3/ticker/price');
    return new Set(readAnswer(Tickers, list, 'prices').map((t) => t.symbol));
  };
  let symbols: ReturnType<typeof readSymbols> | undefined;
  return pastPrices(async (base, quote, at) => {
    const known = isCurrency(base) && isCurrency(quote) ? null : await (symbols ??= readSymbols());
    if (known?.has(base + quote) === true) {
      const startTime = Math.floor(at.getTime() / 3_600_000) * 3_600_000;
      const query = `symbol=${encodeURIComponent(base + quote)}&interval=1h&startTime=${startTime}`;
      const list = await publicCall(context, `/api/v3/klines?${query}&limit=1`);
      const [first] = readAnswer(Klines, list, 'past prices');
      if (first !== undefined && first[0] - startTime < DAY) return first[1];
    }
    return elsewhere.at(base, quote, at);
  });
}

async function readHistory(context: HistoryContext): Promise<HistoryPart> {
  const [account] = context.accounts;
  if (account === undefined) return { accounts: [], cursor: context.cursor, more: false };
  const stored = Cursor.safeParse(context.cursor);
  const cursor: Cursor = stored.success ? stored.data : { readTo: null, walk: null, lastTrade: {} };
  const from = cursor.readTo === null ? OPENED : cursor.readTo - OVERLAP;
  const walk = cursor.walk ?? { top: context.now.getTime(), step: STEPS[0], at: from };
  const found: Found = { orders: [], cashFlows: [] };
  const poundsAt = pastMarket(context);
  const next = await RUN[walk.step]({
    context,
    cursor,
    from,
    top: walk.top,
    at: walk.at,
    found,
    poundsAt,
  });
  const nextStep = STEPS[STEPS.indexOf(walk.step) + 1];
  const goesOn =
    next !== null
      ? { ...walk, at: next }
      : nextStep !== undefined
        ? { ...walk, step: nextStep, at: nextStep === 'trades' ? 0 : from }
        : null;
  return {
    accounts: [{ externalId: account.externalId, data: { currency: POUNDS, ...found } }],
    cursor: { ...cursor, walk: goesOn, ...(goesOn === null ? { readTo: walk.top } : {}) },
    more: goesOn !== null,
  };
}

export const binance: Connector = {
  id: ID,
  name: NAME,
  usualType: 'crypto',
  credentials: [
    { key: 'key', label: 'API key', secret: false },
    { key: 'secret', label: 'Secret key', secret: true },
  ],
  steps: [
    'Sign in to Binance, open your profile, then API Management, and create a system-generated key.',
    'Leave only Enable Reading on. Finance refuses a key that can trade or move money.',
    'Copy both keys. The secret key is shown once.',
  ],
  readNow,
  readHistory,
};
