import {
  AccountDetail,
  AccountGrowth,
  AccountList,
  AllowanceAnswer,
  ErrorAnswer,
  GainsAnswer,
  InstrumentDetail,
  PositionList,
  PaymentList,
  SessionState,
  TotalGrowth,
  type AccountChange,
  type ErrorCode,
  type NewAccount,
  type NewPayments,
  type NewTransfer,
  type NewValues,
  type PaymentChange,
  type TaxYearChange,
} from '@finance/core';
import { z } from 'zod';

/** A request the API refused, or one that never reached it (`offline`). */
export class ApiError extends Error {
  override name = 'ApiError';
  constructor(readonly code: ErrorCode | 'offline') {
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
        : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError('offline');
  }
  if (response.ok) return response;
  const answer = ErrorAnswer.safeParse(await response.json().catch(() => null));
  throw new ApiError(answer.success ? answer.data.error.code : 'internal_error');
}

const read = async <T>(path: string, schema: z.ZodType<T>): Promise<T> =>
  schema.parse(await (await send('GET', path)).json());

const since = (from: string | null) => (from === null ? '' : `?from=${from}`);

const accountPath = (id: string) => `/accounts/${encodeURIComponent(id)}`;

export const api = {
  session: () => read('/session', SessionState),
  signIn: (password: string) => send('POST', '/session', { password }),
  signOut: () => send('DELETE', '/session'),
  accounts: async () => (await read('/accounts', AccountList)).accounts,
  account: (id: string) => read(accountPath(id), AccountDetail),
  growth: (from: string | null) => read(`/growth${since(from)}`, TotalGrowth),
  accountGrowth: async (id: string, from: string | null) =>
    (await read(`${accountPath(id)}/growth${since(from)}`, AccountGrowth)).growth,
  positions: async () => (await read('/holdings', PositionList)).positions,
  gains: () => read('/gains', GainsAnswer),
  instrument: (id: string) => read(`/holdings/${encodeURIComponent(id)}`, InstrumentDetail),
  addAccount: async (account: NewAccount) =>
    z.object({ id: z.string() }).parse(await (await send('POST', '/accounts', account)).json()).id,
  changeAccount: (id: string, change: AccountChange) => send('PATCH', accountPath(id), change),
  deleteAccount: (id: string) => send('DELETE', accountPath(id)),
  setValue: (id: string, date: string, amount: number) =>
    send('PUT', `${accountPath(id)}/values/${date}`, { amount }),
  deleteValue: (id: string, date: string) => send('DELETE', `${accountPath(id)}/values/${date}`),
  setValues: (input: NewValues) => send('POST', '/accounts/values', input),
  payments: async (id: string) => (await read(`${accountPath(id)}/payments`, PaymentList)).payments,
  addPayments: (id: string, input: NewPayments) =>
    send('POST', `${accountPath(id)}/payments`, input),
  changePayment: (id: string, paymentId: string, change: PaymentChange) =>
    send('PUT', `${accountPath(id)}/payments/${paymentId}`, change),
  deletePayment: (id: string, paymentId: string) =>
    send('DELETE', `${accountPath(id)}/payments/${paymentId}`),
  addTransfer: (input: NewTransfer) => send('POST', '/transfers', input),
  /** The tax year that is running, when no year is given. */
  allowances: (year: number | null) =>
    read(year === null ? '/allowances' : `/allowances/${year}`, AllowanceAnswer),
  setTaxYear: (year: number, change: TaxYearChange) => send('PUT', `/allowances/${year}`, change),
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
    case 'transfer_mismatch':
      return 'Money cannot transfer between these two accounts.';
    case 'tapered_limit_range':
      return 'That is not a possible lower limit for this tax year.';
    case 'not_found':
      return 'This no longer exists.';
    default:
      return 'That did not work. Try again.';
  }
}
