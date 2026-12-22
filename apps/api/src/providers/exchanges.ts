import type { Exchange, Order, Trade, Transaction } from 'ccxt';
import { z } from 'zod';
import {
  asking,
  marketNow,
  marketThen,
  openExchange,
  type CREDENTIAL_KEYS,
  type ExchangeId,
} from './ccxt-client';
import { cryptoAccount, movedFlow, tradeOrders, valuedFlow, type PoundsAt } from './crypto';
import { readAnswer } from './http';
import { absolute, Decimal, decimalText, isNegative, isZero, negated, POUNDS } from './numbers';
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
 * The crypto exchanges that are read through ccxt. What differs between them is a row of `EXCHANGES`:
 * how long a period and how many rows one answer can have. Nobody has tried them with a real account.
 */

const DAY = 86_400_000;

interface List {
  /** The longest period one request may ask for. */
  days: number;
  /** A full answer has this many rows, so there may be more. */
  rows: number;
  /** The exchange forgets older ones. */
  keptDays?: number;
  /** How to say the end of the period, when ccxt has no common name for it. */
  until?: (end: number) => Record<string, number>;
}

interface Traits {
  id: ExchangeId;
  name: string;
  /** The first year with accounts: nothing is asked for before it. */
  opened: number;
  /** What to type in, by ccxt's names. API key and secret when left out. */
  fields?: readonly [(typeof CREDENTIAL_KEYS)[number], string][];
  /** Where the page to make a key is, and the rights to turn on. */
  makeKey: string;
  rights: string;
  /** ccxt's names of the wallets to add up. Its usual one when left out. */
  wallets?: readonly string[];
  /** Throws for a key that can do more than read. Returns the exchange's id of the account. */
  checkKey?: (exchange: Exchange) => Promise<string>;
  /** Deposits and withdrawals: one list each, or both in one. Left out: it has no such list. */
  moves?: List & { together?: boolean };
  trades?: List & {
    /** One pair of coins at a time, or filled orders in place of trades. */
    by?: 'pair' | 'order';
  };
  /** Both lists are one here, read from new to old by row number. */
  pages?: { rows: number };
}

const refuseIf = (name: string, more: boolean) => {
  if (more) throw new ConnectorError('key_too_powerful', `The ${name} key can do more than read`);
};

/** Calls an endpoint of the exchange that ccxt has no common name for. */
async function raw<T>(
  exchange: Exchange,
  method: string,
  schema: z.ZodType<T>,
  what: string,
  query: object = {},
): Promise<T> {
  type Call = (query: object) => Promise<unknown>;
  const call = (exchange as unknown as Record<string, Call>)[method];
  return readAnswer(schema, await call?.call(exchange, query), `${exchange.id}: ${what}`);
}

const Id = z.union([z.string(), z.number()]).transform(String);
const OkxConfig = z.object({ data: z.tuple([z.object({ uid: Id, perm: z.string() })]) });
const BybitKey = z.object({ result: z.object({ userID: Id, readOnly: z.number() }) });
const BitfinexRights = z.array(z.tuple([z.string(), z.number(), z.number()]).rest(z.unknown()));
const BitfinexUser = z.tuple([Id]).rest(z.unknown());

/** The first are open to people in the UK. */
const EXCHANGES: readonly Traits[] = [
  {
    id: 'revolutx',
    name: 'Revolut X',
    opened: 2024,
    fields: [
      ['apiKey', 'API key'],
      ['privateKey', 'Private key'],
    ],
    makeKey:
      'Make an Ed25519 key pair on your computer, sign in to exchange.revolut.com, open Profile, then API keys, and add the public key there.',
    rights: 'read',
    trades: { days: 30, rows: 1000, by: 'order' },
  },
  {
    id: 'bitstamp',
    name: 'Bitstamp',
    opened: 2011,
    makeKey: 'Sign in to Bitstamp, open Settings, then API access, and create a key.',
    rights: 'Account balance and User transactions',
    pages: { rows: 1000 },
  },
  {
    id: 'okx',
    name: 'OKX',
    opened: 2017,
    fields: [
      ['apiKey', 'API key'],
      ['secret', 'Secret key'],
      ['password', 'Passphrase'],
    ],
    makeKey: 'Sign in to OKX, open your profile, then API, and create a key for API trading.',
    rights: 'Read',
    wallets: ['spot', 'funding'],
    checkKey: async (exchange) => {
      const { data } = await raw(exchange, 'privateGetAccountConfig', OkxConfig, 'the key');
      refuseIf('OKX', data[0].perm !== 'read_only');
      return data[0].uid;
    },
    moves: { days: 90, rows: 100 },
    trades: { days: 30, rows: 100, keptDays: 89 },
  },
  {
    id: 'bybit',
    name: 'Bybit',
    opened: 2019,
    makeKey: 'Sign in to Bybit, open your profile, then API, and create a system-generated key.',
    rights: 'Read-Only, for orders, trades and assets',
    wallets: ['spot', 'funding'],
    checkKey: async (exchange) => {
      const { result } = await raw(exchange, 'privateGetV5UserQueryApi', BybitKey, 'the key');
      refuseIf('Bybit', result.readOnly !== 1);
      return result.userID;
    },
    moves: { days: 30, rows: 50 },
    trades: { days: 7, rows: 100, keptDays: 729 },
  },
  {
    id: 'cryptocom',
    name: 'Crypto.com Exchange',
    opened: 2019,
    makeKey:
      'Sign in to the Crypto.com Exchange, open Settings, then API Keys, and create a key. This is not the Crypto.com app, which has no keys.',
    rights: 'Can Read',
    moves: { days: 90, rows: 200 },
    trades: { days: 1, rows: 100 },
  },
  {
    id: 'blockchaincom',
    name: 'Blockchain.com Exchange',
    opened: 2019,
    fields: [['secret', 'API secret']],
    makeKey: 'Sign in to exchange.blockchain.com, open Settings, then API, and create a key.',
    rights: 'view',
    moves: { days: 90, rows: 100, until: (to) => ({ to }) },
    trades: { days: 90, rows: 100, until: (to) => ({ to }) },
  },
  {
    id: 'bitvavo',
    name: 'Bitvavo',
    opened: 2018,
    makeKey: 'Sign in to Bitvavo, open Settings, then API, and request a key.',
    rights: 'View information',
    moves: { days: 365, rows: 1000, until: (end) => ({ end }) },
    trades: { days: 5000, rows: 1000, by: 'pair' },
  },
  {
    id: 'bitfinex',
    name: 'Bitfinex',
    opened: 2013,
    makeKey: 'Sign in to Bitfinex, open your profile, then API Keys, and create a key.',
    rights: 'reading Account Info, Account History, Orders and Wallets',
    wallets: ['exchange', 'funding', 'margin'],
    checkKey: async (exchange) => {
      const rights = await raw(
        exchange,
        'privatePostAuthRPermissions',
        BitfinexRights,
        'the rights of the key',
      );
      refuseIf(
        'Bitfinex',
        rights.some(([, , write]) => write === 1),
      );
      return (await raw(exchange, 'privatePostAuthRInfoUser', BitfinexUser, 'the user'))[0];
    },
    moves: { days: 365, rows: 1000, until: (end) => ({ end }), together: true },
    trades: { days: 365, rows: 1000, until: (end) => ({ end }) },
  },
  {
    id: 'gate',
    name: 'Gate',
    opened: 2017,
    makeKey: 'Sign in to Gate, open your profile, then API Management, and create an APIv4 key.',
    rights: 'Read Only, for Spot, Wallet and Account',
    moves: { days: 30, rows: 500 },
    trades: { days: 30, rows: 1000 },
  },
  {
    id: 'bitget',
    name: 'Bitget',
    opened: 2018,
    fields: [
      ['apiKey', 'API key'],
      ['secret', 'Secret key'],
      ['password', 'Passphrase'],
    ],
    makeKey: 'Sign in to Bitget, open your profile, then API Keys, and create a key.',
    rights: 'Read-only, for Spot and Wallet',
    moves: { days: 30, rows: 100 },
    trades: { days: 89, rows: 100, keptDays: 89, by: 'pair' },
  },
  {
    id: 'mexc',
    name: 'MEXC',
    opened: 2018,
    makeKey: 'Sign in to MEXC, open your profile, then API Management, and create a key.',
    rights: 'reading Account, Spot and Withdrawals',
    moves: { days: 7, rows: 1000, keptDays: 89, until: (endTime) => ({ endTime }) },
    trades: { days: 29, rows: 100, keptDays: 29, by: 'pair' },
  },
  {
    id: 'coinmate',
    name: 'CoinMate',
    opened: 2014,
    fields: [
      ['uid', 'Client ID'],
      ['apiKey', 'Public key'],
      ['secret', 'Private key'],
    ],
    makeKey: 'Sign in to CoinMate, open your account, then API, and create a key.',
    rights: 'Account Info',
    moves: {
      days: 365,
      rows: 1000,
      until: (timestampTo) => ({ timestampTo }),
      together: true,
    },
    trades: { days: 365, rows: 1000, until: (timestampTo) => ({ timestampTo }) },
  },
  {
    id: 'poloniex',
    name: 'Poloniex',
    opened: 2014,
    makeKey: 'Sign in to Poloniex, open your profile, then API Keys, and create a key.',
    rights: 'Read',
    moves: {
      days: 180,
      rows: 1000,
      until: (to) => ({ end: Math.floor(to / 1000) }),
      together: true,
    },
    trades: { days: 90, rows: 1000 },
  },
];

/* What is held now. */

async function readNow(traits: Traits, context: ReadContext): Promise<ProviderAccount[]> {
  const { id, name } = traits;
  const exchange = await openExchange(id, name, context);
  const balances = await asking(exchange, async () => {
    const externalId = (await traits.checkKey?.(exchange)) ?? 'main';
    const held: { asset: string; quantity: string }[] = [];
    for (const wallet of traits.wallets ?? [undefined]) {
      const { total } = await exchange.fetchBalance(wallet === undefined ? {} : { type: wallet });
      for (const [asset, amount] of Object.entries(total ?? {})) {
        held.push({ asset, quantity: decimalText(amount ?? 0) ?? '0' });
      }
    }
    return { externalId, held };
  });
  const data = await cryptoAccount(id, balances.held, marketNow(exchange, context), context.now);
  return [{ externalId: balances.externalId, name, institution: id, data }];
}

/* History. */

/** Looks this far back again: a transfer can take days, and an order can stay open for weeks. */
const OVERLAP = 30 * DAY;
/** Requests in one part. Each part is stored before the next. */
const PART = 40;
/** What a person is likely to have paid with. */
const QUOTES = new Set(['GBP', 'EUR', 'USD', 'USDT', 'USDC', 'BTC', 'ETH']);
/** More requests than this for one period: the exchange does not keep to the period asked for. */
const MOST_PER_PERIOD = 200;

type Kind = 'deposit' | 'withdrawal';
/** `both` is a list that says of each row which of the two it is. */
type Step = Kind | 'both' | 'trades';

function stepsOf({ moves, trades, pages }: Traits): Step[] {
  if (pages !== undefined) return ['both'];
  return [
    ...(moves === undefined
      ? []
      : moves.together === true
        ? (['both'] as const)
        : (['deposit', 'withdrawal'] as const)),
    ...(trades === undefined ? [] : (['trades'] as const)),
  ];
}

/**
 * `readTo`: everything up to this moment was read once. `walk` is a read under way: the number of
 * its step, the pair of coins there, and the moment (or the row, for pages) where it goes on.
 * `pairs` are the ones ever traded.
 */
const Cursor = z.object({
  readTo: z.number().nullable(),
  walk: z
    .object({ top: z.number(), step: z.number(), pair: z.string().nullable(), at: z.number() })
    .nullable(),
  pairs: z.array(z.string()),
});
type Cursor = z.infer<typeof Cursor>;
const NEVER_READ: Cursor = { readTo: null, walk: null, pairs: [] };

interface Run {
  traits: Traits;
  exchange: Exchange;
  poundsAt: PoundsAt;
  orders: ProviderOrder[];
  cashFlows: ProviderCashFlow[];
}

const textOf = (value: string | number | null | undefined) =>
  value == null ? null : decimalText(value);

interface Move {
  type: string | undefined;
  id: string;
  at: number;
  asset: string;
  amount: string;
  fee: string | null;
}

/** Null for one that is not done, or that says too little. */
function moveOf(tx: Transaction, kind: Kind | null): Move | null {
  const { timestamp: at, currency: asset, status } = tx;
  const amount = textOf(tx.amount);
  if (status !== 'ok' || at === undefined || asset === undefined || amount === null) return null;
  const id = tx.id ?? tx.txid ?? `${asset}:${at}`;
  return { type: kind ?? tx.type, id, at, asset, amount, fee: textOf(tx.fee?.cost) };
}

async function addMove(run: Run, move: Move): Promise<void> {
  const { type, id, asset, amount, fee } = move;
  if (type !== 'deposit' && type !== 'withdrawal') return;
  const at = new Date(move.at);
  const ref = `${type}:${id}`;
  const quantity = type === 'deposit' ? absolute(amount) : negated(absolute(amount));
  const add = async (flow: Pick<ProviderCashFlow, 'ref' | 'kind'>, much: string) =>
    run.cashFlows.push(...(await valuedFlow({ ...flow, asset, quantity: much, at }, run.poundsAt)));
  await add({ ref, kind: movedFlow(asset, quantity) }, quantity);
  if (type === 'withdrawal' && fee !== null) {
    await add({ ref: `${ref}:fee`, kind: 'fee' }, negated(absolute(fee)));
  }
}

interface Fill {
  ref: string;
  at: number | undefined;
  symbol: string | undefined;
  side: string | undefined;
  amount: string | null;
  cost: string | null;
  fee: { asset: string | undefined; quantity: string | null };
}

const fillOfTrade = (t: Trade): Fill => ({
  ref: `trade:${t.symbol}:${t.id ?? `${t.order}:${t.timestamp}:${t.amount}:${t.price}`}`,
  at: t.timestamp,
  symbol: t.symbol,
  side: t.side,
  amount: textOf(t.amount),
  cost: textOf(t.cost),
  fee: { asset: t.fee?.currency, quantity: textOf(t.fee?.cost) },
});

const fillOfOrder = (o: Order): Fill => ({
  ref: `order:${o.id}`,
  at: o.timestamp,
  symbol: o.symbol,
  side: o.side,
  amount: textOf(o.filled),
  cost: textOf(o.cost),
  fee: { asset: o.fee?.currency, quantity: textOf(o.fee?.cost) },
});

async function addFill(run: Run, fill: Fill): Promise<void> {
  const { ref, at, side, amount, cost, fee } = fill;
  const [base, quote] = (fill.symbol ?? '').split('/');
  // A name such as BTC/USDT:USDT is a future.
  if (base === undefined || quote === undefined || quote.includes(':')) return;
  if (at === undefined || amount === null || cost === null || isZero(amount)) return;
  if (side !== 'buy' && side !== 'sell') return;
  // Below zero it is a rebate of a fraction of a penny: left out.
  const paid = fee.quantity === null || isNegative(fee.quantity) ? '0' : fee.quantity;
  const of = (asset: string, quantity: string) => ({
    asset,
    quantity,
    fee: fee.asset === asset ? paid : '0',
  });
  const [coins, money] = [of(base, amount), of(quote, cost)];
  const elsewhere = fee.asset !== undefined && fee.asset !== base && fee.asset !== quote;
  run.orders.push(
    ...(await tradeOrders(
      {
        ref,
        at: new Date(at),
        ...(side === 'buy' ? { out: money, into: coins } : { out: coins, into: money }),
        ...(elsewhere && !isZero(paid)
          ? { otherFee: { asset: fee.asset as string, quantity: paid } }
          : {}),
      },
      run.poundsAt,
    )),
  );
}

/** Asks once for a period, adds what it finds, and says how many rows there were. */
async function askOnce(
  run: Run,
  step: Step,
  pair: string | null,
  [from, to]: readonly [number, number],
): Promise<number> {
  const { exchange, traits } = run;
  const list = step === 'trades' ? traits.trades : traits.moves;
  if (list === undefined) return 0;
  const until = (list.until ?? ((end: number) => ({ until: end })))(to);
  const { rows } = list;
  if (step === 'trades') {
    const found =
      traits.trades?.by === 'order'
        ? (await exchange.fetchClosedOrders(undefined, from, rows, until)).map(fillOfOrder)
        : (await exchange.fetchMyTrades(pair ?? undefined, from, rows, until)).map(fillOfTrade);
    for (const fill of found) await addFill(run, fill);
    return found.length;
  }
  const found = await (step === 'both'
    ? exchange.fetchDepositsWithdrawals(undefined, from, rows, until)
    : step === 'deposit'
      ? exchange.fetchDeposits(undefined, from, rows, until)
      : exchange.fetchWithdrawals(undefined, from, rows, until));
  for (const tx of found) {
    const move = moveOf(tx, step === 'both' ? null : step);
    if (move !== null) await addMove(run, move);
  }
  return found.length;
}

/**
 * Reads a whole period. A full answer may have left rows out, and exchanges do not agree on which
 * ones, so the period is then asked for again in halves. What is found twice has the same `ref`.
 */
async function askAll(
  run: Run,
  step: Step,
  pair: string | null,
  period: readonly [number, number],
): Promise<number> {
  const full = (step === 'trades' ? run.traits.trades : run.traits.moves)?.rows ?? Infinity;
  const left = [period];
  let asked = 0;
  for (let next = left.pop(); next !== undefined; next = left.pop()) {
    const [from, to] = next;
    asked += 1;
    if (asked > MOST_PER_PERIOD) {
      throw new ConnectorError('unexpected', `${run.traits.name}: a period never ends`);
    }
    const found = await askOnce(run, step, pair, next);
    if (found < full || to - from < 1000) continue;
    const middle = Math.floor((from + to) / 2);
    left.push([middle + 1, to], [from, middle]);
  }
  return asked;
}

/** The pairs to ask for: all on the first read, then those used before and those of coins held. */
async function pairsToAsk({ exchange }: Run, cursor: Cursor): Promise<string[]> {
  await exchange.loadMarkets();
  const all = Object.values(exchange.markets ?? {}).filter(
    (m) => m !== undefined && m.spot === true && QUOTES.has(m.quote),
  );
  if (cursor.readTo === null) return all.map((m) => m.symbol).sort();
  const { total } = await exchange.fetchBalance();
  const held = new Set(Object.keys(total ?? {}));
  const known = new Set(cursor.pairs);
  return all
    .filter((m) => held.has(m.base) || known.has(m.symbol))
    .map((m) => m.symbol)
    .sort();
}

const Row = z.looseObject({
  id: Id,
  type: Id,
  datetime: z.string(),
  fee: Decimal.nullish(),
});
type Row = z.infer<typeof Row>;

const atOf = (row: Row) => Date.parse(`${row.datetime.replace(' ', 'T')}Z`);
const NOT_AMOUNTS = new Set(['id', 'type', 'fee', 'order_id', 'datetime', 'status', 'price']);

/**
 * One row of Bitstamp's list. It has a field for each coin, such as `btc`, and one for the price,
 * such as `btc_usd`. ccxt takes less than one coin for none, so this is read here.
 */
async function addRow(run: Run, row: Row): Promise<void> {
  const amounts = Object.entries(row).flatMap(([field, value]) => {
    const amount = NOT_AMOUNTS.has(field) ? undefined : Decimal.safeParse(value).data;
    return amount === undefined || isZero(amount) ? [] : [[field, amount] as const];
  });
  const at = atOf(row);
  const fee = row.fee ?? '0';
  // 0: deposit, 1: withdrawal, 2: trade. The others move coins inside Bitstamp.
  if (row.type === '2') {
    const pair = amounts.map(([field]) => field).find((field) => field.includes('_'));
    const [base = '', quote = ''] = (pair ?? '').split('_');
    const sizeOf = (asset: string) => amounts.find(([field]) => field === asset)?.[1] ?? null;
    const [amount, cost] = [sizeOf(base), sizeOf(quote)];
    if (amount === null || cost === null) return;
    await addFill(run, {
      ref: `trade:${row.id}`,
      at,
      symbol: `${base}/${quote}`.toUpperCase(),
      side: isNegative(amount) ? 'sell' : 'buy',
      amount: absolute(amount),
      cost: absolute(cost),
      fee: { asset: quote.toUpperCase(), quantity: fee },
    });
  } else if (row.type === '0' || row.type === '1') {
    const [asset, amount] = amounts.find(([field]) => !field.includes('_')) ?? [];
    if (asset === undefined || amount === undefined) return;
    await addMove(run, {
      type: row.type === '0' ? 'deposit' : 'withdrawal',
      id: row.id,
      at,
      asset: asset.toUpperCase(),
      amount,
      fee,
    });
  }
}

/** Bitstamp's one list, from new to old. Returns the next row to ask for, or null at the end. */
async function readPages(run: Run, size: number, from: number, first: number) {
  const { exchange } = run;
  let offset = first;
  await exchange.loadMarkets();
  for (let i = 0; i < PART; i += 1) {
    const query = { limit: size, offset, sort: 'desc' };
    const what = 'the transactions';
    const rows = await raw(exchange, 'privatePostUserTransactions', z.array(Row), what, query);
    for (const row of rows) await addRow(run, row);
    offset += rows.length;
    const last = rows.at(-1);
    if (rows.length < size || last === undefined || atOf(last) < from) return null;
  }
  return offset;
}

async function readHistory(traits: Traits, context: HistoryContext): Promise<HistoryPart> {
  const [account] = context.accounts;
  if (account === undefined) return { accounts: [], cursor: context.cursor, more: false };
  const cursor = Cursor.safeParse(context.cursor).data ?? NEVER_READ;
  const { id, name } = traits;
  const exchange = await openExchange(id, name, context);
  const run: Run = {
    traits,
    exchange,
    poundsAt: marketThen(exchange, context),
    orders: [],
    cashFlows: [],
  };
  const steps = stepsOf(traits);
  const from = cursor.readTo === null ? Date.UTC(traits.opened, 0, 1) : cursor.readTo - OVERLAP;
  const walk = cursor.walk ?? {
    top: context.now.getTime(),
    step: 0,
    pair: null,
    at: traits.pages === undefined ? from : 0,
  };
  const traded = new Set(cursor.pairs);

  /** Goes on where the walk is, for about `PART` requests. Null when every step is done. */
  const goOn = async (): Promise<Cursor['walk']> => {
    if (traits.pages !== undefined) {
      const at = await readPages(run, traits.pages.rows, from, walk.at);
      return at === null ? null : { ...walk, at };
    }
    let asked = 0;
    let { step, pair, at } = walk;
    for (; step < steps.length; step += 1, pair = null, at = from) {
      const kind = steps[step] as Step;
      const list = kind === 'trades' ? traits.trades : traits.moves;
      const kept = walk.top - (list?.keptDays ?? Infinity) * DAY;
      const start = Math.max(from, kept);
      const byPair = kind === 'trades' && traits.trades?.by === 'pair';
      const pairs: (string | null)[] = byPair ? await pairsToAsk(run, cursor) : [null];
      for (const each of pairs) {
        // The pairs are in order, so a stored one says which were done, also after one was added.
        if (each !== null && pair !== null && each < pair) continue;
        let begin = each === pair ? Math.max(at, start) : start;
        while (begin < walk.top) {
          if (asked >= PART) return { ...walk, step, pair: each, at: begin };
          const end = Math.min(begin + (list?.days ?? 1) * DAY - 1, walk.top);
          const before = run.orders.length;
          asked += await askAll(run, kind, each, [begin, end]);
          if (each !== null && run.orders.length > before) traded.add(each);
          begin = end + 1;
        }
      }
    }
    return null;
  };

  const next = await asking(exchange, goOn);
  const { orders, cashFlows } = run;
  return {
    accounts: [{ externalId: account.externalId, data: { currency: POUNDS, orders, cashFlows } }],
    cursor: { readTo: next === null ? walk.top : cursor.readTo, walk: next, pairs: [...traded] },
    more: next !== null,
  };
}

/* The connectors. */

function stepsToConnect(traits: Traits): string[] {
  const { name, makeKey, rights, checkKey, moves, pages } = traits;
  return [
    makeKey,
    checkKey === undefined
      ? `Give the key only this access: ${rights}. ${name} does not tell Finance what a key can do, so check that it cannot trade or withdraw.`
      : `Give the key only this access: ${rights}. Finance refuses a key that can trade or move money.`,
    ...(moves === undefined && pages === undefined
      ? [`${name} lists no deposits and withdrawals, so add those to the account by hand.`]
      : []),
    'Finance reads what is in the ordinary wallets. Coins in earn products and futures are not counted.',
  ];
}

export const exchanges: readonly Connector[] = EXCHANGES.map((traits) => ({
  id: traits.id,
  name: traits.name,
  usualType: 'crypto',
  untested: true,
  credentials: (
    traits.fields ?? [
      ['apiKey', 'API key'],
      ['secret', 'Secret key'],
    ]
  ).map(([key, label]) => ({ key, label, secret: key !== 'apiKey' && key !== 'uid' })),
  steps: stepsToConnect(traits),
  readNow: (context) => readNow(traits, context),
  readHistory: (context) => readHistory(traits, context),
}));
