import type { Exchange } from 'ccxt';
import { z } from 'zod';
import { asking, marketNow, marketThen, openExchange } from './ccxt-client';
import { cryptoAccount, isCurrency, movedFlow, tradeOrders, valuedFlow } from './crypto';
import { readAnswer } from './http';
import { absolute, Decimal, isNegative, isZero, POUNDS } from './numbers';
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
 * Coinbase. ccxt signs the requests. The history is read here, from the list of transactions of each
 * wallet: it has the simple purchases and rewards too, which the list of trades leaves out.
 * https://docs.cdp.coinbase.com/coinbase-app/track-apis/transactions
 */

const ID = 'coinbase';
const NAME = 'Coinbase';
const DAY = 86_400_000;
/** Looks this far back again: a transfer can stay pending for days. */
const OVERLAP = 14 * DAY;
/** Requests in one part. Each part is stored before the next. */
const PART = 40;

const Permissions = z.object({
  can_trade: z.boolean(),
  can_transfer: z.boolean(),
  portfolio_uuid: z.string(),
});
const Amount = z.object({ amount: Decimal, currency: z.string() });
const Transaction = z.object({
  id: z.string(),
  type: z.string(),
  status: z.string(),
  amount: Amount,
  native_amount: Amount,
  created_at: z.iso.datetime({ offset: true }),
  details: z.object({ payment_method_name: z.string().nullish() }).nullish(),
});
type Transaction = z.infer<typeof Transaction>;
const Page = z.object({ next_starting_after: z.string().nullish() }).nullish();
const Wallets = z.object({
  data: z.array(z.object({ id: z.string(), balance: Amount })),
  pagination: Page,
});
type Wallet = z.infer<typeof Wallets>['data'][number];
const Transactions = z.object({ data: z.array(Transaction), pagination: Page });

type Call = 'v3PrivateGetBrokerageKeyPermissions' | 'v2PrivateGetAccounts' | typeof TRANSACTIONS;
const TRANSACTIONS = 'v2PrivateGetAccountsAccountIdTransactions';

const ask = async <T>(exchange: Exchange, call: Call, schema: z.ZodType<T>, query: object = {}) =>
  readAnswer(
    schema,
    await (exchange as unknown as Record<Call, (query: object) => Promise<unknown>>)[call](query),
    `${NAME}: ${call}`,
  );

/** Every wallet, also the empty ones, in the order of their ids. */
async function walletsOf(exchange: Exchange): Promise<Wallet[]> {
  const wallets: Wallet[] = [];
  for (let after: string | null | undefined; ;) {
    const query = { limit: 100, ...(after == null ? {} : { starting_after: after }) };
    const page = await ask(exchange, 'v2PrivateGetAccounts', Wallets, query);
    wallets.push(...page.data);
    const next = page.pagination?.next_starting_after;
    if (next == null || next === '' || next === after) {
      return wallets.sort((a, b) => (a.id < b.id ? -1 : 1));
    }
    after = next;
  }
}

async function readNow(context: ReadContext): Promise<ProviderAccount[]> {
  const exchange = await openExchange(ID, NAME, context);
  const { externalId, held } = await asking(exchange, async () => {
    const key = await ask(exchange, 'v3PrivateGetBrokerageKeyPermissions', Permissions);
    if (key.can_trade || key.can_transfer) {
      throw new ConnectorError('key_too_powerful', `The ${NAME} key can do more than read`);
    }
    await exchange.loadMarkets();
    const held = (await walletsOf(exchange)).map(({ balance }) => ({
      asset: balance.currency,
      quantity: balance.amount,
    }));
    return { externalId: key.portfolio_uuid, held };
  });
  const data = await cryptoAccount(ID, held, marketNow(exchange, context), context.now);
  return [{ externalId, name: NAME, institution: ID, data }];
}

/* What a type of transaction is. Those that are not here move money inside Coinbase, or are unknown. */

const TRADES = new Set([
  'buy',
  'sell',
  'trade',
  'advanced_trade_fill',
  'wrap_asset',
  'unwrap_asset',
]);
const MOVES = new Set([
  'send',
  'receive',
  'fiat_deposit',
  'fiat_withdrawal',
  'exchange_deposit',
  'exchange_withdrawal',
  'pro_deposit',
  'pro_withdrawal',
  'intx_deposit',
  'intx_withdrawal',
  'vault_withdrawal',
]);
const REWARDS = new Set([
  'earn_payout',
  'incentives_rewards_payout',
  'inflation_reward',
  'interest',
  'staking_reward',
  'subscription_rebate',
]);

interface Found {
  orders: ProviderOrder[];
  cashFlows: ProviderCashFlow[];
}

type PoundsAt = ReturnType<typeof marketThen>;

async function addTransaction(found: Found, tx: Transaction, poundsAt: PoundsAt): Promise<void> {
  if (tx.status !== 'completed' || isZero(tx.amount.amount)) return;
  const at = new Date(tx.created_at);
  const { currency: asset, amount: quantity } = tx.amount;
  const add = async (ref: string, kind: ProviderCashFlow['kind'], what = { asset, quantity }) => {
    found.cashFlows.push(...(await valuedFlow({ ref, kind, ...what, at }, poundsAt)));
  };
  if (MOVES.has(tx.type)) return add(tx.id, movedFlow(asset, quantity));
  if (REWARDS.has(tx.type)) return add(tx.id, 'interest');
  if (tx.type === 'subscription') return add(tx.id, 'fee');
  // A trade has a row in the wallet of each side. A coin's row makes an order; money's says no more.
  if (!TRADES.has(tx.type) || isCurrency(asset)) return;
  const sold = isNegative(quantity);
  const coins = { asset, quantity: absolute(quantity), fee: '0' };
  const { currency, amount } = tx.native_amount;
  const money = { asset: currency, quantity: absolute(amount), fee: '0' };
  found.orders.push(
    ...(await tradeOrders(
      { ref: tx.id, at, ...(sold ? { out: coins, into: money } : { out: money, into: coins }) },
      poundsAt,
    )),
  );
  // Paid straight from a card or a bank: that money has no row of its own.
  const method = tx.details?.payment_method_name ?? 'Wallet';
  if (!/wallet|cash|balance/i.test(method)) {
    const through = sold ? `-${money.quantity}` : money.quantity;
    await add(`${tx.id}:paid`, movedFlow(currency, through), {
      asset: currency,
      quantity: through,
    });
  }
}

/** `readTo`: all was read to this moment. `walk` is a read under way: its wallet and last row. */
const Cursor = z.object({
  readTo: z.number().nullable(),
  walk: z.object({ top: z.number(), wallet: z.string(), after: z.string().nullable() }).nullable(),
});
type Cursor = z.infer<typeof Cursor>;

async function readHistory(context: HistoryContext): Promise<HistoryPart> {
  const [account] = context.accounts;
  if (account === undefined) return { accounts: [], cursor: context.cursor, more: false };
  const { readTo, walk } = Cursor.safeParse(context.cursor).data ?? { readTo: null, walk: null };
  const exchange = await openExchange(ID, NAME, context);
  const poundsAt = marketThen(exchange, context);
  const found: Found = { orders: [], cashFlows: [] };
  const top = walk?.top ?? context.now.getTime();
  const from = readTo === null ? 0 : readTo - OVERLAP;

  /** Goes on for about `PART` requests. Null when every wallet is done. */
  const goOn = async (): Promise<Cursor['walk']> => {
    await exchange.loadMarkets();
    let asked = 0;
    for (const { id: wallet } of await walletsOf(exchange)) {
      if (walk !== null && wallet < walk.wallet) continue;
      let after = walk?.wallet === wallet ? walk.after : null;
      for (let more = true; more; asked += 1) {
        if (asked >= PART) return { top, wallet, after };
        const query = {
          account_id: wallet,
          limit: 100,
          ...(after === null ? {} : { starting_after: after }),
        };
        // From new to old.
        const { data, pagination } = await ask(exchange, TRANSACTIONS, Transactions, query);
        for (const tx of data) await addTransaction(found, tx, poundsAt);
        const last = data.at(-1);
        const next = pagination?.next_starting_after;
        more = last !== undefined && next != null && next !== '' && next !== after;
        if (last !== undefined && Date.parse(last.created_at) < from) more = false;
        after = next ?? null;
      }
    }
    return null;
  };

  const next = await asking(exchange, goOn);
  return {
    accounts: [{ externalId: account.externalId, data: { currency: POUNDS, ...found } }],
    cursor: { readTo: next === null ? top : readTo, walk: next } satisfies Cursor,
    more: next !== null,
  };
}

export const coinbase: Connector = {
  id: ID,
  name: NAME,
  usualType: 'crypto',
  untested: true,
  credentials: [
    { key: 'apiKey', label: 'API key name', secret: false },
    { key: 'secret', label: 'Private key', secret: true },
  ],
  steps: [
    'Sign in at portal.cdp.coinbase.com, open API keys, then Secret API keys, and create a key.',
    'Under the advanced settings, turn on only View and choose ECDSA as the signature algorithm.',
    'Copy the key name, which starts with organizations/, and the whole private key with its BEGIN and END lines.',
    'Finance refuses a key that can trade or transfer.',
  ],
  readNow,
  readHistory,
};
