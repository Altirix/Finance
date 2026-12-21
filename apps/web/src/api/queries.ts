import { QueryCache, QueryClient, queryOptions } from '@tanstack/react-query';
import { api, ApiError } from './client';

/** What the screens read, kept between screens and read again when it may have changed. */
export const sessionQuery = queryOptions({ queryKey: ['session'], queryFn: api.session });
export const accountsQuery = queryOptions({ queryKey: ['accounts'], queryFn: api.accounts });
export const accountQuery = (id: string) =>
  queryOptions({ queryKey: ['accounts', id], queryFn: () => api.account(id) });
export const connectionsQuery = queryOptions({
  queryKey: ['connections'],
  queryFn: api.connections,
  // A read runs in the background: look again until it ends.
  refetchInterval: (query) =>
    query.state.data?.connections.some((c) => c.reading) === true ? READING_MS : false,
});

const READING_MS = 5000;
const RETRIES = 2;

function createClient(): QueryClient {
  const client: QueryClient = new QueryClient({
    // The session ran out on the server: read it again, and the app shows the sign-in screen.
    queryCache: new QueryCache({
      onError: (error) => {
        if (error instanceof ApiError && error.code === 'signed_out') {
          void client.invalidateQueries({ queryKey: sessionQuery.queryKey });
        }
      },
    }),
    defaultOptions: {
      queries: {
        staleTime: 10_000,
        // Only a lost connection or a failing server is worth asking again.
        retry: (count, error) =>
          count < RETRIES &&
          error instanceof ApiError &&
          (error.code === 'offline' || error.code === 'internal_error'),
      },
    },
  });
  return client;
}

export const queryClient = createClient();

/** After any change to accounts: the list and every account are read again. */
export const accountsChanged = (): Promise<void> =>
  queryClient.invalidateQueries({ queryKey: accountsQuery.queryKey });

/** After any change to a connection, which can change accounts too. */
export async function connectionsChanged(): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: connectionsQuery.queryKey }),
    accountsChanged(),
  ]);
}

/**
 * Once every query on screen has its first answer, or after `limitMs`. A move between screens
 * (app/screen-move.ts) waits for it, so the new screen comes in whole.
 */
export function whenLoaded(limitMs: number): Promise<void> {
  const loading = () =>
    queryClient.isFetching({ predicate: (query) => query.state.status === 'pending' }) > 0;
  if (!loading()) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      stop();
      resolve();
    };
    const timer = setTimeout(done, limitMs);
    const stop = queryClient.getQueryCache().subscribe(() => {
      if (!loading()) done();
    });
  });
}
