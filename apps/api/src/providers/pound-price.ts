import { divideDecimals, multiplyDecimals } from '@finance/core';
import { isZero, POUNDS } from './numbers';

/** What one `base` costs in `quote`, or null when that pair has no price. */
export type PairPrice = (base: string, quote: string) => Promise<string | null>;

/** Few coins trade in pounds: the others go through one of these. */
const BRIDGES = ['USD', 'USDT', 'USDC', 'EUR', 'BTC'];

async function eitherWay(pair: PairPrice, base: string, quote: string): Promise<string | null> {
  const direct = await pair(base, quote);
  if (direct !== null && !isZero(direct)) return direct;
  const inverse = await pair(quote, base);
  return inverse === null || isZero(inverse) ? null : divideDecimals('1', inverse);
}

/** What one unit of a coin or currency is worth in pounds, or null when nothing says. */
export async function poundPrice(asset: string, pair: PairPrice): Promise<string | null> {
  if (asset === POUNDS) return '1';
  const direct = await eitherWay(pair, asset, POUNDS);
  if (direct !== null) return direct;
  for (const bridge of BRIDGES) {
    if (bridge === asset) continue;
    const toBridge = await eitherWay(pair, asset, bridge);
    if (toBridge === null) continue;
    const toPounds = await eitherWay(pair, bridge, POUNDS);
    if (toPounds !== null) return multiplyDecimals(toBridge, toPounds);
  }
  return null;
}

/** Prices at a past moment, asked for once in each hour. */
export function pastPrices(
  priceAt: (base: string, quote: string, at: Date) => Promise<string | null>,
): (asset: string, at: Date) => Promise<string | null> {
  const asked = new Map<string, Promise<string | null>>();
  return (asset, at) => {
    const hour = Math.floor(at.getTime() / 3_600_000);
    return poundPrice(asset, (base, quote) => {
      const key = `${base}/${quote}@${hour}`;
      const known = asked.get(key) ?? priceAt(base, quote, at);
      asked.set(key, known);
      return known;
    });
  };
}
