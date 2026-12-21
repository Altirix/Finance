import {
  AccountDetail,
  AccountList,
  AccountPrices,
  ErrorAnswer,
  ImportReport,
  ListingChosen,
  ListingSearch,
  SessionState,
  type AccountChange,
  type ErrorCode,
  type NewAccount,
  type PriceListing,
} from '@finance/core';
import { z } from 'zod';

/** A request the API refused, or one that never reached it (`offline`). */
export class ApiError extends Error {
  override name = 'ApiError';
  constructor(
    readonly code: ErrorCode | 'offline',
    /** The server's words, for a problem only it can name. */
    readonly detail = '',
  ) {
    super(code);
  }
}

async function send(method: string, path: string, body?: unknown): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`/v1${path}`, {
      method,
      ...(body === undefined
        ? {}
        : body instanceof FormData
          ? { body }
          : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError('offline');
  }
  if (response.ok) return response;
  const answer = ErrorAnswer.safeParse(await response.json().catch(() => null));
  if (!answer.success) throw new ApiError('internal_error');
  throw new ApiError(answer.data.error.code, answer.data.error.message);
}

const read = async <T>(path: string, schema: z.ZodType<T>): Promise<T> =>
  schema.parse(await (await send('GET', path)).json());

const accountPath = (id: string) => `/accounts/${encodeURIComponent(id)}`;

export const api = {
  session: () => read('/session', SessionState),
  signIn: (password: string) => send('POST', '/session', { password }),
  signOut: () => send('DELETE', '/session'),
  accounts: async () => (await read('/accounts', AccountList)).accounts,
  account: (id: string) => read(accountPath(id), AccountDetail),
  addAccount: async (account: NewAccount) =>
    z.object({ id: z.string() }).parse(await (await send('POST', '/accounts', account)).json()).id,
  changeAccount: (id: string, change: AccountChange) => send('PATCH', accountPath(id), change),
  deleteAccount: (id: string) => send('DELETE', accountPath(id)),
  setValue: (id: string, date: string, amount: number) =>
    send('PUT', `${accountPath(id)}/values/${date}`, { amount }),
  /** With `preview` nothing is stored: the answer says what an import would do. */
  importFiles: async (id: string, files: readonly File[], preview: boolean) => {
    const form = new FormData();
    for (const file of files) form.append('file', file);
    const path = `${accountPath(id)}/import${preview ? '?preview=1' : ''}`;
    return ImportReport.parse(await (await send('POST', path, form)).json());
  },
  prices: (id: string) => read(`${accountPath(id)}/prices`, AccountPrices),
  searchListings: async (query: string) =>
    (await read(`/listings?q=${encodeURIComponent(query)}`, ListingSearch)).listings,
  chooseListing: async (instrumentId: string, listing: PriceListing) => {
    const response = await send('PUT', `/instruments/${instrumentId}/listing`, listing);
    return ListingChosen.parse(await response.json());
  },
  joinInstruments: (instrumentId: string, into: string) =>
    send('POST', `/instruments/${instrumentId}/join`, { into }),
  deleteValue: (id: string, date: string) => send('DELETE', `${accountPath(id)}/values/${date}`),
};

/** What to tell the person when a step failed. */
export function problemText(error: unknown): string {
  const code = error instanceof ApiError ? error.code : null;
  switch (code) {
    case 'offline':
      return 'The server cannot be reached. Check your connection and try again.';
    case 'wrong_password':
      return 'That is not the password.';
    case 'too_many_attempts':
      return 'Too many attempts. Wait a few minutes, then try again.';
    case 'date_in_future':
      return 'The date is in the future.';
    case 'file_problem':
    case 'account_connected':
    case 'prices_unavailable':
      return (error as ApiError).detail;
    case 'not_found':
      return 'This account no longer exists.';
    default:
      return 'That did not work. Try again.';
  }
}
