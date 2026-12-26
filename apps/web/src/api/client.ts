import {
  AccountDetail,
  AccountGrowth,
  AccountList,
  AccountPrices,
  AddedAccounts,
  AllowanceAnswer,
  BenchmarkAnswer,
  BillsAnswer,
  CategoryRuleList,
  ConnectionList,
  ErrorAnswer,
  FeesAnswer,
  GoalList,
  GainsAnswer,
  ImportReport,
  type ImportName,
  InstrumentDetail,
  ListingChosen,
  ListingSearch,
  MixAnswer,
  PaidHistoryAnswer,
  ForecastAnswer,
  OverlapAnswer,
  ReminderList,
  PaymentList,
  PositionList,
  SaversAnswer,
  SessionState,
  SignInStarted,
  SignInStep,
  SpendingAnswer,
  TotalGrowth,
  type AccountChange,
  type AccountFeeChange,
  type GoalInput,
  type BenchmarkId,
  type BillInput,
  type CategoryRuleInput,
  type ConnectionProblem,
  type EarlierLossesChange,
  type ErrorCode,
  type ForecastInput,
  type MixTarget,
  type NewAccount,
  type StandInChange,
  type NewConnection,
  type NewPayments,
  type NewSignIn,
  type NewTransfer,
  type NewValues,
  type PaymentChange,
  type PriceListing,
  type SaverInput,
  type SaverMoneyInput,
  type SignInReturn,
  type SpendingCategory,
  type TaxBandChange,
  type TaxYearChange,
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

const readId = async (response: Response): Promise<string> =>
  z.object({ id: z.string() }).parse(await response.json()).id;
const since = (from: string | null) => (from === null ? '' : `?from=${from}`);

const accountPath = (id: string) => `/accounts/${encodeURIComponent(id)}`;
const connectionPath = (id: string) => `/connections/${encodeURIComponent(id)}`;

export const api = {
  session: () => read('/session', SessionState),
  /** The provider's page, which then sends the browser back to `from`. */
  startSignIn: async (from: string) =>
    SignInStarted.parse(await (await send('POST', '/session', { from })).json()),
  accounts: async () => (await read('/accounts', AccountList)).accounts,
  account: (id: string) => read(accountPath(id), AccountDetail),
  growth: (from: string | null) => read(`/growth${since(from)}`, TotalGrowth),
  accountGrowth: (id: string, from: string | null) =>
    read(`${accountPath(id)}/growth${since(from)}`, AccountGrowth),
  benchmark: (from: string | null) => read(`/benchmark${since(from)}`, BenchmarkAnswer),
  setBenchmark: (benchmark: BenchmarkId) => send('PUT', '/benchmark', { benchmark }),
  overlap: () => read('/overlap', OverlapAnswer),
  setStandIn: (change: StandInChange) => send('PUT', '/overlap/stand-in', change),
  mix: () => read('/mix', MixAnswer),
  setMixTarget: (target: MixTarget | null) => send('PUT', '/mix/target', { target }),
  positions: async () => (await read('/holdings', PositionList)).positions,
  gains: () => read('/gains', GainsAnswer),
  instrument: (id: string) => read(`/holdings/${encodeURIComponent(id)}`, InstrumentDetail),
  addAccount: async (account: NewAccount) => readId(await send('POST', '/accounts', account)),
  changeAccount: (id: string, change: AccountChange) => send('PATCH', accountPath(id), change),
  deleteAccount: (id: string) => send('DELETE', accountPath(id)),
  setValue: (id: string, date: string, amount: number) =>
    send('PUT', `${accountPath(id)}/values/${date}`, { amount }),
  dismissGap: (id: string) => send('POST', `${accountPath(id)}/gap/dismiss`),
  /** With `preview` nothing is stored: the answer says what an import would do. */
  importFiles: async (
    id: string,
    files: readonly File[],
    preview: boolean,
    names: readonly ImportName[] = [],
  ) => {
    const form = new FormData();
    form.append('names', JSON.stringify(names));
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
  connections: () => read('/connections', ConnectionList),
  connect: async (connection: NewConnection) =>
    readId(await send('POST', '/connections', connection)),
  replaceKey: (id: string, credentials: Record<string, string>) =>
    send('PUT', `${connectionPath(id)}/credentials`, { credentials }),
  /** The provider's sign-in page, or what to choose from first. */
  startConnection: async (connection: NewSignIn) =>
    SignInStep.parse(await (await send('POST', '/connections/sign-in', connection)).json()),
  signInAgain: async (id: string) =>
    SignInStep.parse(await (await send('POST', `${connectionPath(id)}/sign-in`)).json()),
  /** Back from the provider's sign-in page. Returns the connection's id. */
  finishConnection: async (back: SignInReturn) =>
    readId(await send('POST', '/connections/signed-in', back)),
  readConnection: (id: string) => send('POST', `${connectionPath(id)}/read`),
  addNewAccounts: async (id: string) =>
    AddedAccounts.parse(await (await send('POST', `${connectionPath(id)}/accounts`)).json()).added,
  disconnect: (id: string) => send('DELETE', connectionPath(id)),
  setValues: (input: NewValues) => send('POST', '/accounts/values', input),
  payments: async (id: string) => (await read(`${accountPath(id)}/payments`, PaymentList)).payments,
  addPayments: (id: string, input: NewPayments) =>
    send('POST', `${accountPath(id)}/payments`, input),
  changePayment: (id: string, paymentId: string, change: PaymentChange) =>
    send('PUT', `${accountPath(id)}/payments/${paymentId}`, change),
  deletePayment: (id: string, paymentId: string) =>
    send('DELETE', `${accountPath(id)}/payments/${paymentId}`),
  exportAll: async () => (await send('GET', '/export')).blob(),
  paid: () => read('/paid', PaidHistoryAnswer),
  addTransfer: (input: NewTransfer) => send('POST', '/transfers', input),
  /** The tax year that is running, when no year is given. */
  allowances: (year: number | null) =>
    read(year === null ? '/allowances' : `/allowances/${year}`, AllowanceAnswer),
  setTaxYear: (year: number, change: TaxYearChange) => send('PUT', `/allowances/${year}`, change),
  setTaxBand: (year: number, change: TaxBandChange) =>
    send('PUT', `/allowances/${year}/tax-band`, change),
  setEarlierLosses: (year: number, change: EarlierLossesChange) =>
    send('PUT', `/allowances/${year}/earlier-losses`, change),
  forecast: () => read('/forecast', ForecastAnswer),
  setForecast: (plan: ForecastInput) => send('PUT', '/forecast', plan),
  fees: () => read('/fees', FeesAnswer),
  setAccountFee: (id: string, fee: AccountFeeChange['fee']) =>
    send('PUT', `/fees/accounts/${id}`, { fee }),
  /** Null: not known. */
  setFundCharge: (instrumentId: string, charge: string | null) =>
    send('PUT', `/fees/funds/${instrumentId}`, { charge }),
  goals: () => read('/goals', GoalList),
  /** Null takes the goal away. */
  setGoal: (accountId: string, goal: GoalInput | null) =>
    send('PUT', `/goals/${accountId}`, { goal }),
  savers: () => read('/savers', SaversAnswer),
  setSaverMoney: (money: SaverMoneyInput) => send('PUT', '/savers/money', money),
  addSaver: (saver: SaverInput) => send('POST', '/savers', saver),
  changeSaver: (id: string, saver: SaverInput) => send('PUT', `/savers/${id}`, saver),
  deleteSaver: (id: string) => send('DELETE', `/savers/${id}`),
  /** The month that is running, when no month is given. */
  spending: (month: string | null) =>
    read(month === null ? '/spending' : `/spending/${month}`, SpendingAnswer),
  chooseCategory: (paymentId: string, category: SpendingCategory | null) =>
    send('PUT', `/spending/payments/${paymentId}`, { category }),
  spendingRules: async () => (await read('/spending/rules', CategoryRuleList)).rules,
  setSpendingRule: (rule: CategoryRuleInput) => send('POST', '/spending/rules', rule),
  deleteSpendingRule: (id: string) => send('DELETE', `/spending/rules/${id}`),
  reminders: async () => (await read('/reminders', ReminderList)).reminders,
  bills: () => read('/bills', BillsAnswer),
  addBill: (bill: BillInput) => send('POST', '/bills', bill),
  changeBill: (id: string, bill: BillInput) => send('PUT', `/bills/${id}`, bill),
  deleteBill: (id: string) => send('DELETE', `/bills/${id}`),
};

/** Why a provider could not be read, and what to do about it. */
const PROVIDER_PROBLEMS: Record<ConnectionProblem, string> = {
  key_refused: 'The provider did not accept what you entered. Check it, or make a new key.',
  key_too_powerful:
    'This key can trade or move money. Make one that can only read, and delete this one.',
  key_lacks_access: 'This key may not read everything that is needed. Check its permissions.',
  key_unreadable: 'The stored key no longer opens. Enter it again.',
  sign_in_again:
    'The provider is no longer signed in to one of your banks or brokers. Sign in to it again at the provider, such as SnapTrade or Lunch Flow, then press Update now.',
  consent_ended:
    'The bank no longer lets Finance read this. Open the connection and sign in again.',
  not_approved:
    "The bank has not let Finance in yet. Open the bank's app and allow it, then try again. If the app does not ask, sign in again.",
  no_accounts:
    'The key works, but it reads no accounts. Connect your bank or broker at the provider first, then try again.',
  busy: 'The provider asks to wait. Try again in a few minutes.',
  unreachable: 'The provider did not answer. Try again later.',
  region_blocked: 'The provider does not answer from where your server is.',
  unexpected: 'The provider gave an answer that Finance cannot read.',
};

export const connectionProblemText = (problem: ConnectionProblem): string =>
  PROVIDER_PROBLEMS[problem];

const isProviderProblem = (code: ErrorCode | 'offline' | null): code is ConnectionProblem =>
  code !== null && Object.hasOwn(PROVIDER_PROBLEMS, code);

/** What to tell the person when a step failed. */
/** Asked for something that was removed, or never was. */
export const isGone = (error: unknown): boolean =>
  error instanceof ApiError && error.code === 'not_found';

/** Why a screen could not be read. "Try again" is on the button under it. */
export const loadProblemText = (error: unknown): string =>
  error instanceof ApiError && error.code !== 'internal_error'
    ? problemText(error)
    : 'This could not be loaded.';

export function problemText(error: unknown): string {
  const code = error instanceof ApiError ? error.code : null;
  if (isProviderProblem(code)) return connectionProblemText(code);
  switch (code) {
    case 'offline':
      return 'The server cannot be reached. Check your connection and try again.';
    case 'sso_unavailable':
      return 'The sign-in provider cannot be reached. Try again later.';
    case 'too_many_attempts':
      return 'Too many attempts. Wait a few minutes, then try again.';
    case 'date_in_future':
      return 'The date is in the future.';
    case 'transfer_mismatch':
      return 'Money cannot transfer between these two accounts.';
    case 'tapered_limit_range':
      return 'That is not a possible lower limit for this tax year.';
    case 'too_many_savers':
      return 'The plan cannot take more savers. Remove one first.';
    case 'file_problem':
    case 'account_connected':
    case 'prices_unavailable':
      return (error as ApiError).detail;
    case 'not_found':
      return 'This no longer exists.';
    case 'connections_off':
      return 'Connections are not set up on the server yet.';
    case 'sign_in_expired':
      return 'The sign-in took too long, or was finished already. Look under Connections, or start again.';
    case 'already_connected':
      return 'This account is connected already.';
    case 'cannot_link':
      return 'That account cannot be used for this key. Choose another, or a new account.';
    case 'other_account':
      return 'This key belongs to another account. Add it as a new connection.';
    default:
      return 'That did not work. Try again.';
  }
}
