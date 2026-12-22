import {
  decimalToScaled,
  isCurrencyCode,
  isIsoDay,
  PriceListing,
  scaledToDecimal,
} from '@finance/core';
import { z } from 'zod';
import { PriceError, type Close, type PriceSource } from './source';

/*
 * EODHD (https://eodhd.com/financial-apis). The free plan allows 20 requests a day, one year of
 * history and 20 requests a minute; each search or price request counts as one, also when it fails.
 */

const BASE = 'https://eodhd.com/api';
const TIMEOUT_MS = 15_000;

/** Currencies quoted in hundredths: "GBX" is pence. */
const HUNDREDTHS: Readonly<Record<string, string>> = { GBX: 'GBP', ILA: 'ILS', ZAC: 'ZAR' };

const FoundRow = z.object({
  Code: z.string(),
  Exchange: z.string(),
  Name: z.string().nullish(),
  Currency: z.string().nullish(),
  ISIN: z.string().nullish(),
});
const CloseRow = z.object({ date: z.string(), close: z.number().nullish() });

/** A JSON number as plain decimal text, with at most 10 places. Null when it is not a price. */
function decimalOf(value: number): string | null {
  if (!Number.isFinite(value) || value <= 0 || value >= 1e15) return null;
  const text = value.toFixed(10);
  return decimalToScaled(text) === 0n ? null : scaledToDecimal(decimalToScaled(text));
}

const inMajorUnits = (price: string): string => scaledToDecimal(decimalToScaled(price) / 100n);

export function eodhd(key: string, fetchIt: typeof fetch = fetch): PriceSource {
  async function get<T>(path: string, query: Record<string, string>, row: z.ZodType<T>) {
    const url = `${BASE}/${path}?${new URLSearchParams({ ...query, fmt: 'json', api_token: key })}`;
    let response: Response;
    let body: unknown;
    try {
      response = await fetchIt(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      body = response.ok ? await response.json() : null;
    } catch {
      // The cause may hold the address, and with it the key.
      throw new PriceError('unreachable');
    }
    if (response.status === 401 || response.status === 403) throw new PriceError('key_refused');
    if (response.status === 402 || response.status === 429) throw new PriceError('limit_reached');
    if (response.status === 404) return [];
    if (response.status >= 500) throw new PriceError('unreachable');
    const parsed = z.array(row).safeParse(body);
    if (!parsed.success) throw new PriceError('unexpected');
    return parsed.data;
  }

  async function daily(code: string, from: string, to: string) {
    const rows = await get(`eod/${encodeURIComponent(code)}`, { from, to, period: 'd' }, CloseRow);
    return rows.flatMap(({ date, close }) => {
      const price = close == null ? null : decimalOf(close);
      return price === null || !isIsoDay(date) || date < from || date > to ? [] : [{ date, price }];
    });
  }

  return {
    async search(query) {
      const rows = await get(`search/${encodeURIComponent(query)}`, { limit: '30' }, FoundRow);
      return rows.flatMap((r) => {
        const currency = r.Currency ?? '';
        const listing = PriceListing.safeParse({
          code: `${r.Code}.${r.Exchange}`,
          name: r.Name ?? r.Code,
          currency,
          isin: r.ISIN || null,
        });
        const usable = Object.hasOwn(HUNDREDTHS, currency) || isCurrencyCode(currency);
        return listing.success && usable ? [listing.data] : [];
      });
    },
    async closes({ code, currency }, from, to): Promise<Close[]> {
      const major = Object.hasOwn(HUNDREDTHS, currency) ? HUNDREDTHS[currency] : undefined;
      const rows = await daily(code, from, to);
      return rows.map(({ date, price }) =>
        major === undefined
          ? { date, price, currency }
          : { date, price: inMajorUnits(price), currency: major },
      );
    },
    async rates(currency, from, to) {
      const rows = await daily(`GBP${currency}.FOREX`, from, to);
      return rows.map(({ date, price }) => ({ date, perPound: price }));
    },
  };
}

/** The currency prices of a listing are stored in: pounds for one quoted in pence. */
export const storedCurrency = (quoted: string): string =>
  Object.hasOwn(HUNDREDTHS, quoted) ? (HUNDREDTHS[quoted] as string) : quoted;
