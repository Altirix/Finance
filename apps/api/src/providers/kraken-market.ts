import { z } from 'zod';
import { readAnswer, send } from './http';
import { Decimal } from './numbers';
import type { PairPrice } from './pound-price';
import { ConnectorError, type ReadContext } from './types';

/*
 * Kraken's public prices. They need no key, so other exchanges use them too, for the coins and
 * currencies that they do not price in pounds themselves.
 */

export const KRAKEN_ORIGIN = 'https://api.kraken.com';
type Net = Pick<ReadContext, 'fetch' | 'signal' | 'wait'>;

/** About one public request a second is allowed. */
const PAUSE_MS = 1100;
/** A first trade later than this after the moment asked for says nothing about that moment. */
const NEAR_MS = 2 * 86_400_000;

/** Kraken's older names: X marks a coin, Z a currency. */
const OLD_NAMES = new Map(
  Object.entries({
    XXBT: 'BTC',
    XBT: 'BTC',
    XXDG: 'DOGE',
    XDG: 'DOGE',
    XETH: 'ETH',
    XETC: 'ETC',
    XLTC: 'LTC',
    XMLN: 'MLN',
    XREP: 'REP',
    XXLM: 'XLM',
    XXMR: 'XMR',
    XXRP: 'XRP',
    XZEC: 'ZEC',
    ETH2: 'ETH',
    ZGBP: 'GBP',
    ZUSD: 'USD',
    ZEUR: 'EUR',
    ZCAD: 'CAD',
    ZAUD: 'AUD',
    ZJPY: 'JPY',
  }),
);

/**
 * The usual name of an asset: XXBT is BTC. A suffix says how it is kept (`.S` and `.M` staked, `.F`
 * and `.B` earning, `.HOLD` on its way in), so DOT28.S is DOT. `.T`, a share as a token, stays.
 */
export function krakenAsset(name: string): string {
  const [base = name, suffix] = name.split('.');
  if (suffix === 'T') return name;
  const plain = suffix === 'S' ? base.replace(/(?<=[A-Z]{2})\d{2}$/, '') : base;
  return OLD_NAMES.get(plain) ?? plain;
}

const Envelope = z.object({ error: z.array(z.string()), result: z.unknown().optional() });

/** The `result` of an answer. Kraken says what is wrong in `error`, with status 200. */
export function krakenResult(answer: { status: number; body: unknown }): unknown {
  const { error, result } = readAnswer(Envelope, answer.body, 'Kraken');
  const [first] = error.filter((e) => !e.startsWith('W'));
  if (first === undefined && result !== undefined) return result;
  const text = first ?? '';
  if (/Invalid (key|signature)/i.test(text)) {
    throw new ConnectorError('key_refused', 'Kraken refused the key');
  }
  if (/Permission denied/i.test(text)) {
    throw new ConnectorError('key_lacks_access', 'The Kraken key lacks a permission');
  }
  if (/Rate limit|Throttled|lockout|Too many/i.test(text)) {
    throw new ConnectorError('busy', 'Kraken asks to slow down');
  }
  if (text.startsWith('EService')) {
    throw new ConnectorError('unreachable', 'Kraken is not available');
  }
  // Only the group and name of the error: the rest can repeat what was sent.
  const label = /^E[A-Za-z]+:[A-Za-z ]{1,40}/.exec(text)?.[0] ?? 'an error without a name';
  throw new ConnectorError('unexpected', `Kraken answered ${label}`);
}

const publicCall = async (net: Net, path: string) =>
  krakenResult(await send(net, 'Kraken', `${KRAKEN_ORIGIN}/0/public/${path}`));

const Pairs = z.record(
  z.string(),
  z.object({ altname: z.string(), base: z.string(), quote: z.string() }),
);
const Tickers = z.record(z.string(), z.object({ c: z.tuple([Decimal]).rest(z.unknown()) }));
const Trades = z.record(z.string(), z.unknown());
const Trade = z.tuple([Decimal, z.unknown(), z.number()]).rest(z.unknown());

export interface KrakenMarket {
  now: PairPrice;
  at: (base: string, quote: string, at: Date) => Promise<string | null>;
}

/** Reads the list of pairs and today's prices once each, when first asked for. */
export function krakenMarket(net: Net): KrakenMarket {
  const readPairs = async () => {
    const pairs = readAnswer(Pairs, await publicCall(net, 'AssetPairs'), 'pairs');
    return new Map(
      Object.entries(pairs).map(([key, p]) => [
        `${krakenAsset(p.base)}/${krakenAsset(p.quote)}`,
        { key, altname: p.altname },
      ]),
    );
  };
  let pairs: ReturnType<typeof readPairs> | undefined;
  const pairOf = async (base: string, quote: string) =>
    (await (pairs ??= readPairs())).get(`${base}/${quote}`);

  const readTickers = async () =>
    new Map(Object.entries(readAnswer(Tickers, await publicCall(net, 'Ticker'), 'prices')));
  let tickers: ReturnType<typeof readTickers> | undefined;

  return {
    now: async (base, quote) => {
      const pair = await pairOf(base, quote);
      if (pair === undefined) return null;
      return (await (tickers ??= readTickers())).get(pair.key)?.c[0] ?? null;
    },
    at: async (base, quote, at) => {
      const pair = await pairOf(base, quote);
      if (pair === undefined) return null;
      await net.wait(PAUSE_MS);
      const since = Math.floor(at.getTime() / 1000);
      const query = new URLSearchParams({ pair: pair.altname, since: String(since), count: '1' });
      const answer = readAnswer(Trades, await publicCall(net, `Trades?${query}`), 'trades');
      const list = Object.entries(answer).find(([key]) => key !== 'last')?.[1];
      const [first] = readAnswer(z.array(Trade), list ?? [], 'trades');
      if (first === undefined || first[2] * 1000 - at.getTime() > NEAR_MS) return null;
      return first[0];
    },
  };
}
