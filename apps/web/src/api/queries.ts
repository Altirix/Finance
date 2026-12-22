import {
  keepPreviousData,
  QueryCache,
  QueryClient,
  queryOptions,
  type QueryKey,
} from '@tanstack/react-query';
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
/** Kept apart from `accounts`, like the savers: nothing the server says here depends on them. */
export const forecastQuery = queryOptions({ queryKey: ['forecast'], queryFn: api.forecast });
export const forecastChanged = (): Promise<void> =>
  queryClient.invalidateQueries({ queryKey: forecastQuery.queryKey });
/** Kept apart from `accounts`: nothing here is worked out from them. */
export const saversQuery = queryOptions({ queryKey: ['savers'], queryFn: api.savers });
export const saversChanged = () => changed(saversQuery.queryKey);
/** Under `accounts`: most of them follow from accounts, and signing out forgets them. */
export const remindersQuery = queryOptions({
  queryKey: ['accounts', 'reminders'],
  queryFn: api.reminders,
});
/** Reads something again, with the reminders that follow from it. */
async function changed(queryKey: QueryKey): Promise<void> {
  await Promise.all(
    [queryKey, remindersQuery.queryKey].map((key) =>
      queryClient.invalidateQueries({ queryKey: key }),
    ),
  );
}
/** Under `accounts`, like the bills: a read of an account brings new payments and a new balance. */
export const spendingQuery = (month: string | null) =>
  queryOptions({
    queryKey: ['accounts', 'spending', month],
    queryFn: () => api.spending(month),
    placeholderData: keepPreviousData,
  });
export const spendingRulesQuery = queryOptions({
  queryKey: ['accounts', 'spending', 'rules'],
  queryFn: api.spendingRules,
});
export const spendingChanged = (): Promise<void> =>
  queryClient.invalidateQueries({ queryKey: ['accounts', 'spending'] });
export const billsQuery = queryOptions({ queryKey: ['accounts', 'bills'], queryFn: api.bills });
export const billsChanged = () => changed(billsQuery.queryKey);
export const paymentsQuery = (id: string) =>
  queryOptions({ queryKey: ['accounts', id, 'payments'], queryFn: () => api.payments(id) });
/** Under `accounts` for the same reason as the allowances below. */
export const paidQuery = queryOptions({ queryKey: ['accounts', 'paid'], queryFn: api.paid });
/** Under `accounts`, as every payment and account change can move an allowance. */
export const allowancesQuery = (year: number | null) =>
  queryOptions({
    queryKey: ['accounts', 'allowances', year],
    queryFn: () => api.allowances(year),
  });
/** Under the account's key, so a change to accounts reads it again. */
export const pricesQuery = (id: string) =>
  queryOptions({ queryKey: ['accounts', id, 'prices'], queryFn: () => api.prices(id) });

/*
 * Everything below is worked out from the accounts. Its keys start with the key of the accounts, so
 * `accountsChanged` and signing out reach it too.
 */
/** `from` is the first day of the period; the last period stays on screen while a new one loads. */
export const growthQuery = (from: string | null) =>
  queryOptions({
    queryKey: ['accounts', 'growth', from],
    queryFn: () => api.growth(from),
    placeholderData: keepPreviousData,
  });
export const accountGrowthQuery = (id: string, from: string | null) =>
  queryOptions({
    queryKey: ['accounts', id, 'growth', from],
    queryFn: () => api.accountGrowth(id, from),
    placeholderData: keepPreviousData,
  });
export const benchmarkQuery = (from: string | null) =>
  queryOptions({
    queryKey: ['accounts', 'benchmark', from],
    queryFn: () => api.benchmark(from),
    placeholderData: keepPreviousData,
  });
export const positionsQuery = queryOptions({
  queryKey: ['accounts', 'holdings'],
  queryFn: api.positions,
});
export const overlapQuery = queryOptions({
  queryKey: ['accounts', 'overlap'],
  queryFn: api.overlap,
  // The server reads new lists in the background: look again until they are there.
  refetchInterval: (query) =>
    query.state.data?.parts.some((p) => p.waiting) === true ? LISTS_MS : false,
});
export const mixQuery = queryOptions({ queryKey: ['accounts', 'mix'], queryFn: api.mix });
export const mixChanged = (): Promise<void> =>
  queryClient.invalidateQueries({ queryKey: mixQuery.queryKey });
/** A fund's list decides what the fund counts as in the mix too. */
export async function overlapChanged(): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: overlapQuery.queryKey }),
    mixChanged(),
  ]);
}
export const gainsQuery = queryOptions({ queryKey: ['accounts', 'gains'], queryFn: api.gains });
export const instrumentQuery = (id: string) =>
  queryOptions({ queryKey: ['accounts', 'holdings', id], queryFn: () => api.instrument(id) });

export const feesQuery = queryOptions({ queryKey: ['accounts', 'fees'], queryFn: api.fees });
export const feesChanged = (): Promise<void> =>
  queryClient.invalidateQueries({ queryKey: feesQuery.queryKey });

/** Under `accounts`: every value and payment moves a goal. */
export const goalsQuery = queryOptions({ queryKey: ['accounts', 'goals'], queryFn: api.goals });
export const goalsChanged = (): Promise<void> =>
  queryClient.invalidateQueries({ queryKey: goalsQuery.queryKey });

const READING_MS = 5000;
const LISTS_MS = 30_000;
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
