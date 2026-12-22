import { addDecimals, divideDecimals, londonDay, multiplyDecimals } from '@finance/core';
import { mergeHoldings } from './holdings';
import { absolute, isNegative, isZero, minorOf, negated, POUNDS } from './numbers';
import { poundPrice, type PairPrice } from './pound-price';
import type {
  AccountData,
  ProviderCashFlow,
  ProviderHolding,
  ProviderInstrument,
  ProviderOrder,
} from './types';

/* What the crypto exchanges share. Their accounts are kept in pounds. */

const CURRENCIES = new Set(['GBP', 'USD', 'EUR', 'CAD', 'AUD', 'CHF', 'JPY', 'CZK']);
/** Money rather than a coin: it is cash of the account, not a holding. */
export const isCurrency = (asset: string): boolean => CURRENCIES.has(asset);

const NAMES = new Map([
  ['BTC', 'Bitcoin'],
  ['ETH', 'Ethereum'],
  ['SOL', 'Solana'],
  ['XRP', 'XRP'],
  ['ADA', 'Cardano'],
  ['DOT', 'Polkadot'],
  ['DOGE', 'Dogecoin'],
  ['LTC', 'Litecoin'],
  ['BNB', 'BNB'],
  ['LINK', 'Chainlink'],
  ['USDT', 'Tether'],
  ['USDC', 'USD Coin'],
]);

export const coin = (asset: string): ProviderInstrument => ({
  kind: 'crypto',
  name: NAMES.get(asset) ?? asset,
  symbol: asset,
  isin: null,
  localId: asset,
});

export interface Balance {
  asset: string;
  quantity: string;
}

/**
 * The account now: coins as holdings, currencies as cash. A coin without a price is listed with no
 * value and left out of the total.
 */
export async function cryptoAccount(
  source: string,
  balances: readonly Balance[],
  pair: PairPrice,
  now: Date,
): Promise<AccountData> {
  const date = londonDay(now);
  const items: ProviderHolding[] = [];
  let cash = 0;
  for (const { asset, quantity } of balances) {
    if (isZero(quantity)) continue;
    const price = await poundPrice(asset, pair);
    const value = price === null ? null : minorOf(multiplyDecimals(quantity, price));
    if (isCurrency(asset)) cash += value ?? 0;
    else if (!isNegative(quantity)) {
      items.push({ instrument: coin(asset), quantity, cost: null, value });
    }
  }
  const held = mergeHoldings(source, items);
  const total = held.reduce((sum, h) => sum + (h.value ?? 0), cash);
  return { currency: POUNDS, values: [{ date, total, cash }], holdings: { date, items: held } };
}

/** The price of one unit in pounds at a moment. */
export type PoundsAt = (asset: string, at: Date) => Promise<string | null>;

/** Money or coins that came in (above zero) or went out, valued on their day. */
export async function valuedFlow(
  flow: Pick<ProviderCashFlow, 'ref' | 'kind'> & Balance & { at: Date },
  poundsAt: PoundsAt,
): Promise<ProviderCashFlow[]> {
  const { ref, kind, asset, quantity, at } = flow;
  if (isZero(quantity)) return [];
  const price = await poundsAt(asset, at);
  const amount = price === null ? 0 : minorOf(multiplyDecimals(quantity, price));
  if (amount === 0) return [];
  const paid = isCurrency(asset);
  return [
    {
      ref,
      kind,
      date: londonDay(at),
      amount,
      instrument: paid ? null : coin(asset),
      note: paid && asset === POUNDS ? null : `${absolute(quantity)} ${asset}`,
    },
  ];
}

/** Your own money, or coins that moved to or from somewhere else. */
export function movedFlow(asset: string, quantity: string): ProviderCashFlow['kind'] {
  if (isCurrency(asset)) return isNegative(quantity) ? 'withdrawal' : 'contribution';
  return isNegative(quantity) ? 'transfer_out' : 'transfer_in';
}

export interface Side {
  asset: string;
  /** Above zero, before the fee. */
  quantity: string;
  /** In the same asset: added to what went out, taken from what came in. */
  fee: string;
}

/**
 * One exchange of `out` for `into` as orders: a buy or a sell when one side is money, else a sell of
 * one coin and a buy of the other at the same value. Empty when a price is not known.
 */
export async function tradeOrders(
  trade: { ref: string; at: Date; out: Side; into: Side; otherFee?: Balance },
  poundsAt: PoundsAt,
): Promise<ProviderOrder[]> {
  const { ref, at, out, into, otherFee } = trade;
  const paid = addDecimals([out.quantity, out.fee]);
  const received = addDecimals([into.quantity, negated(into.fee)]);
  if (isZero(paid) || isZero(received) || isNegative(received)) return [];
  if (isCurrency(out.asset) && isCurrency(into.asset)) return [];

  const extraPrice = otherFee === undefined ? '0' : await poundsAt(otherFee.asset, at);
  const extra =
    otherFee === undefined || extraPrice === null
      ? '0'
      : multiplyDecimals(otherFee.quantity, extraPrice);

  const moneySide = isCurrency(out.asset) ? out : isCurrency(into.asset) ? into : null;
  if (moneySide !== null) {
    const rate = await poundsAt(moneySide.asset, at);
    if (rate === null) return [];
    const buy = moneySide === out;
    const other = buy ? into : out;
    const unitPrice = divideDecimals(moneySide.quantity, other.quantity);
    const inPounds = multiplyDecimals(buy ? paid : received, rate);
    const total = addDecimals([inPounds, buy ? extra : negated(extra)]);
    const fee = addDecimals([moneySide.fee, multiplyDecimals(other.fee, unitPrice)]);
    return [
      {
        ref,
        instrument: coin(other.asset),
        side: buy ? 'buy' : 'sell',
        executedAt: at,
        quantity: buy ? received : paid,
        unitPrice,
        priceCurrency: moneySide.asset,
        total: Math.max(0, minorOf(total)),
        fees: minorOf(addDecimals([multiplyDecimals(fee, rate), extra])),
      },
    ];
  }

  const outPrice = await poundsAt(out.asset, at);
  const intoPrice = outPrice === null ? await poundsAt(into.asset, at) : null;
  const value =
    outPrice !== null
      ? multiplyDecimals(paid, outPrice)
      : intoPrice !== null
        ? multiplyDecimals(received, intoPrice)
        : null;
  if (value === null) return [];
  const order = (side: 'buy' | 'sell', asset: string, quantity: string): ProviderOrder => ({
    ref: `${ref}:${side}`,
    instrument: coin(asset),
    side,
    executedAt: at,
    quantity,
    unitPrice: divideDecimals(value, quantity),
    priceCurrency: POUNDS,
    total: minorOf(value),
    fees: null,
  });
  return [order('sell', out.asset, paid), order('buy', into.asset, received)];
}
