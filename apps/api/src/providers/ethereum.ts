import { multiplyDecimals } from '@finance/core';
import { z } from 'zod';
import { cryptoAccount, movedFlow, valuedFlow } from './crypto';
import { readAnswer, send } from './http';
import { krakenMarket } from './kraken-market';
import { Decimal, negated } from './numbers';
import { pastPrices } from './pound-price';
import {
  ConnectorError,
  type Connector,
  type ProviderAccount,
  type ProviderCashFlow,
  type ReadContext,
} from './types';
import { readInParts } from './walk';

/* An Ethereum wallet by its public address, read from Blockscout. https://docs.blockscout.com */

const ID = 'ethereum';
const NAME = 'Ethereum wallet';
const ORIGIN = 'https://api.blockscout.com/1/api/v2/addresses/';
const DAY = 86_400_000;
const OVERLAP = 2 * DAY;
/** The free plan allows five requests a second. */
const PAUSE_MS = 250;
/** Requests in one part. Each part is stored before the next. */
const PART = 20;

/**
 * The tokens that are read, by their contracts. Anyone can send a worthless token with a known
 * name, so a name says nothing. WETH is ether in the form of a token.
 */
const TOKENS = new Map([
  ['0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', { asset: 'ETH', decimals: 18 }],
  ['0xdac17f958d2ee523a2206206994597c13d831ec7', { asset: 'USDT', decimals: 6 }],
  ['0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', { asset: 'USDC', decimals: 6 }],
  ['0x6b175474e89094c44da98b954eedeac495271d0f', { asset: 'DAI', decimals: 18 }],
  ['0x2260fac5e5542a773aa44fbcfedf7c193bc2c599', { asset: 'WBTC', decimals: 8 }],
  ['0x514910771af9ca656af840dff83e8264ecf986ca', { asset: 'LINK', decimals: 18 }],
  ['0x1f9840a85d5af5bf1d1762f925bdaddc4201f984', { asset: 'UNI', decimals: 18 }],
  ['0x7fc66500c84a76ad7e9c93437bfc5ac33e2ddae9', { asset: 'AAVE', decimals: 18 }],
  ['0x95ad61b0a150d79219dcf64e1e6cc01f0b64c4ce', { asset: 'SHIB', decimals: 18 }],
  ['0x6982508145454ce325ddbe47a25d4ec3d2311933', { asset: 'PEPE', decimals: 18 }],
]);
const ETHER = 18;

/** Coins from the smallest unit, which the chain counts in. */
const coins = (units: string, decimals: number) =>
  multiplyDecimals(units, `0.${'1'.padStart(decimals, '0')}`);

function addressOf({ credentials }: ReadContext): string {
  const address = (credentials['address'] ?? '').trim().toLowerCase();
  if (/^0x[0-9a-f]{40}$/.test(address)) return address;
  throw new ConnectorError('key_refused', 'That is not an Ethereum address');
}

/** Null for an address that was never used. */
async function call<T>(
  context: ReadContext,
  path: string,
  schema: z.ZodType<T>,
  query: Record<string, string> = {},
): Promise<T | null> {
  await context.wait(PAUSE_MS);
  const url = `${ORIGIN}${addressOf(context)}${path}?${new URLSearchParams(query)}`;
  const headers = { authorization: `Bearer ${context.credentials['key'] ?? ''}` };
  const { status, body } = await send(context, NAME, url, { headers });
  if (status === 404) return null;
  if (status === 401 || status === 403) {
    throw new ConnectorError('key_refused', 'Blockscout refused the key');
  }
  // The day's free credits are used up.
  if (status === 402) throw new ConnectorError('busy', 'Blockscout asks to wait');
  if (status !== 200) throw new ConnectorError('unexpected', `Blockscout answered ${status}`);
  return readAnswer(schema, body, NAME);
}

const Address = z.object({ coin_balance: Decimal.nullish() });
const Token = z.object({ address_hash: z.string() });
const Tokens = z.array(z.object({ value: Decimal, token: Token.nullable() }));

async function readNow(context: ReadContext): Promise<ProviderAccount[]> {
  const address = await call(context, '', Address);
  const tokens = (await call(context, '/token-balances', Tokens)) ?? [];
  const balances = [
    { asset: 'ETH', quantity: coins(address?.coin_balance ?? '0', ETHER) },
    ...tokens.flatMap(({ token, value }) => {
      const known = TOKENS.get(token?.address_hash.toLowerCase() ?? '');
      return known === undefined
        ? []
        : [{ asset: known.asset, quantity: coins(value, known.decimals) }];
    }),
  ];
  const data = await cryptoAccount(ID, balances, krakenMarket(context).now, context.now);
  return [{ externalId: addressOf(context), name: NAME, institution: ID, data }];
}

const PageKey = z.record(z.string(), z.union([z.string(), z.number()]).nullable());
type PageKey = z.infer<typeof PageKey>;
const time = z.iso.datetime({ offset: true });
/** What each block did to the ether, fees and calls between contracts included. */
const Changes = z.object({
  items: z.array(z.object({ block_number: z.int(), block_timestamp: time, delta: Decimal })),
  next_page_params: PageKey.nullable(),
});
const Party = z.object({ hash: z.string() });
const Transfers = z.object({
  items: z.array(
    z.object({
      transaction_hash: z.string(),
      log_index: z.int(),
      timestamp: time,
      from: Party,
      to: Party,
      token: Token.nullable(),
      // A picture (NFT) has an id in place of a value.
      total: z.object({ value: Decimal.nullish() }).nullable(),
    }),
  ),
  next_page_params: PageKey.nullable(),
});

interface Change {
  ref: string;
  at: Date;
  asset: string;
  quantity: string;
}
interface Page {
  /** Of the last row, also when it was left out. */
  oldest: number;
  changes: Change[];
  next: PageKey | null;
}

const queryOf = (page: PageKey | null) =>
  Object.fromEntries(
    Object.entries(page ?? {}).flatMap(([key, value]) =>
      value === null ? [] : [[key, String(value)]],
    ),
  );
const NOTHING: Page = { oldest: 0, changes: [], next: null };

async function etherPage(context: ReadContext, page: PageKey | null): Promise<Page> {
  const answer = await call(context, '/coin-balance-history', Changes, queryOf(page));
  if (answer === null) return NOTHING;
  const changes = answer.items.map((row) => ({
    ref: `block:${row.block_number}`,
    at: new Date(row.block_timestamp),
    asset: 'ETH',
    quantity: coins(row.delta, ETHER),
  }));
  return { oldest: changes.at(-1)?.at.getTime() ?? 0, changes, next: answer.next_page_params };
}

async function tokenPage(context: ReadContext, page: PageKey | null): Promise<Page> {
  const query = { type: 'ERC-20', ...queryOf(page) };
  const answer = await call(context, '/token-transfers', Transfers, query);
  if (answer === null) return NOTHING;
  const mine = addressOf(context);
  const changes = answer.items.flatMap((row): Change[] => {
    const known = TOKENS.get(row.token?.address_hash.toLowerCase() ?? '');
    const value = row.total?.value;
    const [out, into] = [row.from, row.to].map((p) => p.hash.toLowerCase() === mine);
    if (known === undefined || value == null || out === into) return [];
    const quantity = coins(value, known.decimals);
    return [
      {
        ref: `${row.transaction_hash}:${row.log_index}`,
        at: new Date(row.timestamp),
        asset: known.asset,
        quantity: out ? negated(quantity) : quantity,
      },
    ];
  });
  const oldest = Date.parse(answer.items.at(-1)?.timestamp ?? '') || 0;
  return { oldest, changes, next: answer.next_page_params };
}

const LISTS = [etherPage, tokenPage];

/** One of the `LISTS` and the next page there. */
const Place = z.object({ list: z.int(), page: PageKey.nullable() });
type Place = z.infer<typeof Place>;

const readHistory = readInParts(Place, OVERLAP, async (context, place, { from }) => {
  const poundsAt = pastPrices(krakenMarket(context).at);
  const cashFlows: ProviderCashFlow[] = [];

  /** Goes on for `PART` requests, from new to old. Null when both lists are done. */
  const goOn = async (): Promise<Place | null> => {
    let { list, page } = place ?? { list: 0, page: null };
    for (let asked = 0; ; asked += 1) {
      const read = LISTS[list];
      if (read === undefined) return null;
      if (asked >= PART) return { list, page };
      const { oldest, changes, next } = await read(context, page);
      for (const change of changes) {
        if (change.at.getTime() < from) continue;
        const kind = movedFlow(change.asset, change.quantity);
        cashFlows.push(...(await valuedFlow({ ...change, kind }, poundsAt)));
      }
      page = next;
      if (next === null || oldest < from) [list, page] = [list + 1, null];
    }
  };

  return { cashFlows, next: await goOn() };
});

export const ethereum: Connector = {
  id: ID,
  name: NAME,
  usualType: 'crypto',
  untested: true,
  credentials: [
    { key: 'address', label: 'Address', secret: false },
    { key: 'key', label: 'Blockscout API key', secret: true },
  ],
  steps: [
    'Copy the public address of the wallet, which starts with 0x. Never enter a private key or the recovery words.',
    'Make a free account at dev.blockscout.com and create an API key there. It only looks up public data.',
    `Finance reads ether and these tokens on Ethereum itself: ${[...new Set([...TOKENS.values()].map((t) => t.asset))].filter((a) => a !== 'ETH').join(', ')}. Other tokens and networks, such as Base, are not counted.`,
    'Coins that you stake or lend leave the wallet, so they show as transferred out.',
  ],
  readNow,
  readHistory,
};
