import {
  addDecimals,
  londonDay,
  multiplyDecimals,
  type CashFlowKind,
  type InstrumentKind,
} from '@finance/core';
import { z } from 'zod';
import { accountByAccount } from './account-history';
import { mergeHoldings } from './holdings';
import { readAnswer, send } from './http';
import { inPence, ratesNow, ratesThen, type PastRate } from './in-pounds';
import { absolute, Decimal, isZero, POUNDS } from './numbers';
import {
  ConnectorError,
  type AccountData,
  type Connector,
  type ProviderAccount,
  type ProviderCashFlow,
  type ProviderHolding,
  type ProviderInstrument,
  type ProviderOrder,
  type ReadContext,
} from './types';

/*
 * tastytrade's API (https://developer.tastytrade.com). The person makes an application and a grant
 * for themselves; its refresh token never changes. Finance asks for a pass that can only read, and
 * lasts 15 minutes, whatever the grant allows. Accounts are in dollars there and in pounds here.
 */

const ORIGIN = 'https://api.tastyworks.com';
const ID = 'tastytrade';
const NAME = 'tastytrade';
const AGENT = 'finance/1.0';
const PAGE_SIZE = 1000;
const PAGE_PAUSE_MS = 1000;

type Get = (path: string) => Promise<unknown>;

const Pass = z.object({ access_token: z.string() });

/** Asks for a pass, and returns what reads with it. */
async function signIn(context: ReadContext): Promise<Get> {
  const { secret = '', refreshToken = '' } = context.credentials;
  const granted = await send(context, NAME, `${ORIGIN}/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'user-agent': AGENT },
    body: JSON.stringify({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_secret: secret,
      scope: 'read',
    }),
  });
  if (granted.status === 400 || granted.status === 401) {
    throw new ConnectorError('key_refused', `${NAME} refused the token`);
  }
  const read = (answer: { status: number; body: unknown }) => {
    if (answer.status === 401) throw new ConnectorError('key_refused', `${NAME} refused the pass`);
    if (answer.status === 403) {
      throw new ConnectorError('key_lacks_access', `The ${NAME} grant lacks access`);
    }
    if (answer.status !== 200) {
      throw new ConnectorError('unexpected', `${NAME} answered ${answer.status}`);
    }
    return answer.body;
  };
  const { access_token: pass } = readAnswer(Pass, read(granted), 'pass');
  const headers = { authorization: `Bearer ${pass}`, 'user-agent': AGENT };
  return async (path) => read(await send(context, NAME, `${ORIGIN}${path}`, { headers }));
}

const Accounts = z.object({
  data: z.object({
    items: z.array(
      z.object({
        account: z.object({
          'account-number': z.string(),
          nickname: z.string().nullish(),
          'is-closed': z.boolean().nullish(),
        }),
      }),
    ),
  }),
});
const Balances = z.object({
  data: z.object({
    'cash-balance': Decimal,
    'net-liquidating-value': Decimal,
    currency: z.string().default('USD'),
  }),
});
const Positions = z.object({
  data: z.object({
    items: z.array(
      z.object({
        symbol: z.string(),
        'instrument-type': z.string(),
        quantity: Decimal,
        'quantity-direction': z.string(),
        'mark-price': Decimal.nullish(),
        'close-price': Decimal.nullish(),
      }),
    ),
  }),
});

const KINDS = new Map<string, InstrumentKind>([
  ['Equity', 'share'],
  ['Cryptocurrency', 'crypto'],
]);

/** Null for options, futures and the like, which the app does not keep. */
function toInstrument(type: string | null | undefined, listed: string | null | undefined) {
  const kind = KINDS.get(type ?? '');
  if (kind === undefined || !listed) return null;
  // A coin is listed as BTC/USD.
  const symbol = listed.split('/')[0] ?? listed;
  return { kind, name: symbol, symbol, isin: null, localId: symbol } satisfies ProviderInstrument;
}

const pathOf = (accountNumber: string) => `/accounts/${encodeURIComponent(accountNumber)}`;

async function readNow(context: ReadContext): Promise<ProviderAccount[]> {
  const get = await signIn(context);
  const rate = ratesNow(context);
  const date = londonDay(context.now);
  const { data: listed } = readAnswer(Accounts, await get('/customers/me/accounts'), 'accounts');
  const read: ProviderAccount[] = [];
  for (const { account } of listed.items) {
    if (account['is-closed'] === true) continue;
    const number = account['account-number'];
    const { data: balances } = readAnswer(
      Balances,
      await get(`${pathOf(number)}/balances`),
      'balances',
    );
    const { data: positions } = readAnswer(
      Positions,
      await get(`${pathOf(number)}/positions?include-marks=true`),
      'positions',
    );
    const pence = (amount: string) => inPence(amount, balances.currency, rate);

    const items: ProviderHolding[] = [];
    for (const position of positions.items) {
      const instrument = toInstrument(position['instrument-type'], position.symbol);
      const { quantity } = position;
      if (instrument === null || isZero(quantity)) continue;
      if (position['quantity-direction'] !== 'Long') continue;
      const price = position['mark-price'] ?? position['close-price'];
      items.push({
        instrument,
        quantity,
        // What dollars cost in pounds depends on the day: the orders tell.
        cost: null,
        value: price == null ? null : await pence(multiplyDecimals(quantity, price)),
      });
    }
    const total = await pence(balances['net-liquidating-value']);
    const cash = await pence(balances['cash-balance']);
    read.push({
      externalId: number,
      name: `${NAME} ${account.nickname || number}`,
      institution: ID,
      data: {
        currency: POUNDS,
        ...(total === null ? {} : { values: [{ date, total, cash }] }),
        holdings: { date, items: mergeHoldings(ID, items) },
      },
    });
  }
  return read;
}

const Transaction = z.object({
  id: z.number(),
  'transaction-type': z.string(),
  'transaction-sub-type': z.string().nullish(),
  action: z.string().nullish(),
  'instrument-type': z.string().nullish(),
  symbol: z.string().nullish(),
  quantity: Decimal.nullish(),
  price: Decimal.nullish(),
  'executed-at': z.string().refine((text) => !Number.isNaN(Date.parse(text))),
  'net-value': Decimal,
  'net-value-effect': z.string().nullish(),
  commission: Decimal.nullish(),
  'clearing-fees': Decimal.nullish(),
  'regulatory-fees': Decimal.nullish(),
  currency: z.string().default('USD'),
});
type Transaction = z.infer<typeof Transaction>;
const Page = z.object({
  data: z.object({ items: z.array(Transaction) }),
  pagination: z.object({ 'total-pages': z.number() }),
});

/** Null for what is not known to be money in or out. */
function flowKind(subType: string, out: boolean): CashFlowKind | null {
  switch (subType) {
    case 'Deposit':
      return 'contribution';
    case 'Withdrawal':
      return 'withdrawal';
    // The tax held back from a dividend is listed as a dividend that goes out.
    case 'Dividend':
      return out ? 'tax' : 'dividend';
    case 'Credit Interest':
    case 'Debit Interest':
      return 'interest';
    case 'Fee':
      return 'fee';
    case 'Transfer':
      return out ? 'transfer_out' : 'transfer_in';
    default:
      return null;
  }
}

async function addTransaction(
  data: { orders: ProviderOrder[]; cashFlows: ProviderCashFlow[] },
  item: Transaction,
  rateAt: PastRate,
): Promise<void> {
  const at = new Date(item['executed-at']);
  const ref = String(item.id);
  const out = item['net-value-effect'] === 'Debit';
  const subType = item['transaction-sub-type'] ?? '';
  const instrument = toInstrument(item['instrument-type'], item.symbol);
  const pence = (amount: string) =>
    inPence(absolute(amount), item.currency, (currency) => rateAt(currency, at));
  const net = await pence(item['net-value']);
  if (net === null) return;

  if (item['transaction-type'] === 'Money Movement') {
    const kind = flowKind(subType, out);
    if (kind === null || net === 0) return;
    const amount = out ? -net : net;
    data.cashFlows.push({ ref, kind, date: londonDay(at), amount, instrument, note: null });
    return;
  }
  // Shares bought with a dividend are "received"; anything else received or delivered is no order.
  const isOrder =
    item['transaction-type'] === 'Trade' ||
    (item['transaction-type'] === 'Receive Deliver' && subType === 'Dividend');
  const side = /^(buy|sell)\b/i.exec(item.action ?? '')?.[1]?.toLowerCase();
  const { quantity, price } = item;
  if (!isOrder || side === undefined || instrument === null) return;
  if (quantity == null || isZero(quantity) || price == null) return;
  const fees = [item.commission, item['clearing-fees'], item['regulatory-fees']];
  data.orders.push({
    ref,
    instrument,
    side: side === 'buy' ? 'buy' : 'sell',
    executedAt: at,
    quantity: absolute(quantity),
    unitPrice: absolute(price),
    priceCurrency: item.currency,
    total: net,
    fees: await pence(addDecimals(fees.map((fee) => fee ?? '0'))),
  });
}

export const tastytrade: Connector = {
  id: ID,
  name: NAME,
  usualType: 'general',
  manyAccounts: true,
  untested: true,
  credentials: [
    { key: 'secret', label: 'Client secret', secret: true },
    { key: 'refreshToken', label: 'Refresh token', secret: true },
  ],
  steps: [
    'Sign in at my.tastytrade.com and open Manage, My Profile, API, OAuth Applications.',
    'Make a new OAuth client with the scope read, and nothing else. Any address of your own does as the redirect. Copy the client secret: it is shown once.',
    'Press Manage beside the new client, then Create Grant, and copy the refresh token.',
    'Finance only ever asks for reading, whatever the grant allows. Options and futures count in the value, but are not listed as holdings.',
  ],
  readNow,
  readHistory: (context) =>
    accountByAccount(context, async (externalId, from) => {
      const get = await signIn(context);
      const rateAt = ratesThen(context);
      const data = { currency: POUNDS, orders: [], cashFlows: [] } satisfies AccountData;
      for (let page = 0, more = true; more; page += 1) {
        if (page > 0) await context.wait(PAGE_PAUSE_MS);
        const query = new URLSearchParams({
          sort: 'Asc',
          'per-page': String(PAGE_SIZE),
          'page-offset': String(page),
          ...(from === null ? {} : { 'start-date': from }),
        });
        const answer = await get(`${pathOf(externalId)}/transactions?${query}`);
        const { data: found, pagination } = readAnswer(Page, answer, 'transactions');
        for (const item of found.items) await addTransaction(data, item, rateAt);
        more = found.items.length > 0 && page + 1 < pagination['total-pages'];
      }
      return { data, complete: true };
    }),
};
