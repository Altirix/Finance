import type { Exchange, ExchangeOptions } from 'ccxt';
import { sendForText } from './http';
import { krakenMarket } from './kraken-market';
import { pastPrices, type PairPrice } from './pound-price';
import { decimalText } from './numbers';
import { isCurrency, type PoundsAt } from './crypto';
import { ConnectorError, type ReadContext } from './types';

/*
 * ccxt (https://docs.ccxt.com) knows how to sign requests to about a hundred crypto exchanges and
 * how to read their answers. Only this file touches it. Its requests go through the context's own
 * `fetch`, so tests can answer and a read can be stopped.
 */

/** It is large: loaded with the first read, not when the server starts. */
const library = async () => (await import('ccxt')).default;

export type ExchangeId =
  | 'bitfinex'
  | 'bitget'
  | 'bitstamp'
  | 'bitvavo'
  | 'blockchaincom'
  | 'bybit'
  | 'coinbase'
  | 'coinmate'
  | 'cryptocom'
  | 'gate'
  | 'mexc'
  | 'okx'
  | 'poloniex'
  | 'revolutx';

const lastStatus = new WeakMap<Exchange, number>();

/** What can be typed in, by ccxt's names. */
export const CREDENTIAL_KEYS = ['apiKey', 'secret', 'password', 'uid', 'privateKey'] as const;

const PEM = /-----BEGIN ([A-Z ]+)-----(.*?)-----END \1-----/s;

/** A key in PEM form with its line breaks, which a form field or a JSON file takes away. */
export function restorePem(text: string): string {
  const [, label, body] = PEM.exec(text) ?? [];
  if (label === undefined || body === undefined) return text;
  const lines = body.replace(/\\n|\s/g, '').match(/.{1,64}/g) ?? [];
  return [`-----BEGIN ${label}-----`, ...lines, `-----END ${label}-----`, ''].join('\n');
}

/** Only spot markets: the lists of futures and options are long, and Finance does not read them. */
const OPTIONS: ExchangeOptions = { defaultType: 'spot', fetchMarkets: { types: ['spot'] } };

const asText = (value: string | number) => decimalText(value) ?? String(value);

export async function openExchange(
  id: ExchangeId,
  name: string,
  context: ReadContext,
): Promise<Exchange> {
  const ccxt = await library();
  const credentials = Object.fromEntries(
    CREDENTIAL_KEYS.map((key) => [key, restorePem(context.credentials[key] ?? '')]),
  );
  const exchange: Exchange = new ccxt[id]({
    ...credentials,
    options: OPTIONS,
  });
  exchange.name = name;
  // Amounts stay the text that the exchange sent.
  exchange.number = asText as unknown as typeof exchange.number;
  // A list of names and networks. It is not needed, and some exchanges want a wider key for it.
  exchange.has.fetchCurrencies = false;
  exchange.throttle = async (cost?: number) =>
    context.wait((exchange.rateLimit ?? 1000) * (cost ?? 1));
  exchange.fetchImplementation = async (
    url: string,
    init: { method?: 'GET' | 'POST'; headers?: Record<string, string>; body?: string },
  ) => {
    const { method = 'GET', headers = {}, body } = init;
    const answer = await sendForText(context, name, url, {
      method,
      headers,
      ...(body === undefined ? {} : { body }),
    });
    lastStatus.set(exchange, answer.status);
    return new Response(answer.text, { status: answer.status, headers: answer.headers });
  };
  return exchange;
}

/** ccxt's kinds of error. The first that fits: to ccxt, a lost permission is a failed sign-in too. */
const PROBLEMS = [
  ['PermissionDenied', 'key_lacks_access'],
  ['AuthenticationError', 'key_refused'],
  ['RestrictedLocation', 'region_blocked'],
  ['RateLimitExceeded', 'busy'],
  ['DDoSProtection', 'busy'],
  ['NetworkError', 'unreachable'],
] as const;

/** Runs a step with ccxt. Its messages repeat the answer, so only the kind of error is kept. */
export async function asking<T>(exchange: Exchange, step: () => Promise<T>): Promise<T> {
  try {
    return await step();
  } catch (err) {
    const ccxt = await library();
    if (err instanceof ConnectorError || !(err instanceof ccxt.BaseError)) throw err;
    const known = PROBLEMS.find(([kind]) => err instanceof ccxt[kind])?.[1];
    // ccxt knows few of the reasons that go with these, and calls the others an exchange that is down.
    const refused = [401, 403].includes(lastStatus.get(exchange) ?? 0);
    const problem =
      refused && (known === undefined || known === 'unreachable') ? 'key_refused' : known;
    throw new ConnectorError(problem ?? 'unexpected', `${exchange.name}: ${err.name}`);
  }
}

/** Prices now: the exchange's own, else Kraken's. */
export function marketNow(exchange: Exchange, context: ReadContext): PairPrice {
  const elsewhere = krakenMarket(context);
  let tickers: ReturnType<typeof exchange.fetchTickers> | undefined;
  return async (base, quote) => {
    const symbol = `${base}/${quote}`;
    if (exchange.markets?.[symbol] !== undefined) {
      const last = (await asking(exchange, () => (tickers ??= exchange.fetchTickers())))[symbol]
        ?.last;
      if (last !== undefined) return decimalText(last);
    }
    return elsewhere.now(base, quote);
  };
}

const HOUR = 3_600_000;

/** Prices of the past: the hour's opening price at the exchange, else a trade at Kraken. */
export function marketThen(exchange: Exchange, context: ReadContext): PoundsAt {
  const elsewhere = krakenMarket(context);
  return pastPrices(async (base, quote, at) => {
    const symbol = `${base}/${quote}`;
    if (exchange.markets?.[symbol] !== undefined && !(isCurrency(base) && isCurrency(quote))) {
      const start = Math.floor(at.getTime() / HOUR) * HOUR;
      const candles = await asking(exchange, () =>
        exchange.fetchOHLCV(symbol, '1h', start, 1),
      ).catch((err: unknown) => {
        // Many keep only the last months.
        if (err instanceof ConnectorError && err.problem === 'unexpected') return [];
        throw err;
      });
      const [time, open] = candles[0] ?? [];
      if (time !== undefined && open !== undefined && Math.abs(time - start) < 24 * HOUR) {
        return decimalText(open);
      }
    }
    return elsewhere.at(base, quote, at);
  });
}
