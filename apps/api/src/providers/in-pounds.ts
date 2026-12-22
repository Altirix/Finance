import { multiplyDecimals } from '@finance/core';
import { krakenMarket } from './kraken-market';
import { inMajorUnits, minorOf } from './numbers';
import { pastPrices, poundPrice } from './pound-price';
import type { ReadContext } from './types';

/* Accounts that a broker keeps in another currency are kept in pounds here. */

/** What one unit of a currency is worth in pounds, or null when nothing says. */
export type Rate = (currency: string) => Promise<string | null>;
export type PastRate = (currency: string, at: Date) => Promise<string | null>;

/** An amount in pounds, as decimal text. */
export async function inPounds(
  amount: string,
  currency: string,
  rate: Rate,
): Promise<string | null> {
  const major = inMajorUnits(amount, currency);
  const pounds = await rate(major.currency);
  return pounds === null ? null : multiplyDecimals(major.price, pounds);
}

/** An amount in pence. */
export async function inPence(
  amount: string,
  currency: string,
  rate: Rate,
): Promise<number | null> {
  const pounds = await inPounds(amount, currency, rate);
  return pounds === null ? null : minorOf(pounds);
}

/** The rates of now, from Kraken's public prices. */
export function ratesNow(context: ReadContext): Rate {
  const market = krakenMarket(context);
  return (currency) => poundPrice(currency, market.now);
}

/** The rates of a moment in the past. */
export const ratesThen = (context: ReadContext): PastRate => pastPrices(krakenMarket(context).at);
