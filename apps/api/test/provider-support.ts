import type { HistoryContext, HistoryPart, Connector } from '../src/providers/types';

export interface Asked {
  method: string;
  path: string;
  query: URLSearchParams;
  body: URLSearchParams;
  /** The fields of a body in JSON. */
  json: Record<string, unknown>;
  headers: Headers;
}
type Reply = unknown;

/** Stands in for the internet: the first route whose start matches host and path answers. */
export function fakeInternet(routes: Record<string, (asked: Asked) => Reply>) {
  const asked: Asked[] = [];
  const fetch = ((input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const text = typeof init.body === 'string' ? init.body : '';
    const request: Asked = {
      method: init.method ?? 'GET',
      path: `${url.hostname}${url.pathname}`,
      query: url.searchParams,
      body: new URLSearchParams(text),
      json: text.startsWith('{') ? (JSON.parse(text) as Record<string, unknown>) : {},
      headers: new Headers(init.headers),
    };
    asked.push(request);
    const route = routes[request.path];
    if (route === undefined) return Promise.reject(new TypeError(`No route: ${request.path}`));
    const reply = route(request);
    return Promise.resolve(reply instanceof Response ? reply : Response.json(reply));
  }) as typeof globalThis.fetch;
  return { fetch, asked };
}

export function contextWith(
  fetch: typeof globalThis.fetch,
  more: Partial<HistoryContext> = {},
): HistoryContext {
  return {
    credentials: { key: 'made-up-key', secret: 'bWFkZS11cA==' },
    keep: () => Promise.resolve(),
    now: new Date('2026-12-21T12:00:00Z'),
    fetch,
    signal: new AbortController().signal,
    wait: () => Promise.resolve(),
    cursor: null,
    accounts: [{ externalId: 'main', currency: 'GBP' }],
    ...more,
  };
}

/** Reads the whole history, as the service does. */
export async function readAllHistory(connector: Connector, context: HistoryContext) {
  const orders = [];
  const cashFlows = [];
  const shareMoves = [];
  const bankPayments = [];
  let { cursor } = context;
  for (let calls = 0; ; calls += 1) {
    if (calls > 100) throw new Error('The history never ends');
    // Through JSON, as the database keeps it.
    cursor = JSON.parse(JSON.stringify(cursor)) as unknown;
    const part: HistoryPart | undefined = await connector.readHistory?.({ ...context, cursor });
    if (part === undefined) throw new Error('No history');
    for (const { data } of part.accounts) {
      orders.push(...(data.orders ?? []));
      shareMoves.push(...(data.shareMoves ?? []));
      cashFlows.push(...(data.cashFlows ?? []));
      bankPayments.push(...(data.bankPayments ?? []));
    }
    ({ cursor } = part);
    if (!part.more) return { orders, shareMoves, cashFlows, bankPayments, cursor };
  }
}

/** Kraken's public prices: a pound is 1.25 dollars now, and was 1.6 at any moment before. */
export const POUND_PRICES = {
  'api.kraken.com/0/public/AssetPairs': () => ({
    error: [],
    result: { ZGBPZUSD: { altname: 'GBPUSD', base: 'ZGBP', quote: 'ZUSD' } },
  }),
  'api.kraken.com/0/public/Ticker': () => ({
    error: [],
    result: { ZGBPZUSD: { c: ['1.25', '1'] } },
  }),
  'api.kraken.com/0/public/Trades': ({ query }: Asked) => ({
    error: [],
    result: {
      ZGBPZUSD: [['1.6', '1', Number(query.get('since')) + 5, 'b', 'm', '', 1]],
      last: '1',
    },
  }),
};
