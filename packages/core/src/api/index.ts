import { z } from 'zod';
import { ACCOUNT_TYPES, INSTITUTION_IDS } from '../accounts';
import { isIsoDay } from '../dates';
import { DATA_SOURCES, INSTRUMENT_KINDS } from '../ledger';
import { isCurrencyCode } from '../money/currency';
import { MAX_MINOR_AMOUNT } from '../money/limits';

/*
 * The JSON of the HTTP API, read by both sides: the API checks requests with these schemas and
 * the web app checks answers.
 */

export const IsoDay = z.string().refine(isIsoDay, 'Use a real date, such as 2026-04-06');
export const Currency = z.string().refine(isCurrencyCode, 'Use a currency code, such as GBP');
export const MinorAmount = z.int().min(-MAX_MINOR_AMOUNT).max(MAX_MINOR_AMOUNT);

export const MAX_ACCOUNT_NAME = 60;
const AccountName = z.string().trim().min(1).max(MAX_ACCOUNT_NAME);

export const SignIn = z.strictObject({ password: z.string().min(1).max(200) });
export type SignIn = z.infer<typeof SignIn>;

export const SessionState = z.object({
  signedIn: z.boolean(),
  /** False until a password is set on the server: nobody can sign in yet. */
  ready: z.boolean(),
});
export type SessionState = z.infer<typeof SessionState>;

export const NewAccount = z.strictObject({
  name: AccountName,
  institution: z.enum(INSTITUTION_IDS),
  type: z.enum(ACCOUNT_TYPES),
  currency: Currency,
  /** The value it starts with. */
  value: z.strictObject({ date: IsoDay, amount: MinorAmount }),
});
export type NewAccount = z.infer<typeof NewAccount>;

/** The currency stays as it is: every stored amount is in it. */
export const AccountChange = z
  .strictObject({
    name: AccountName,
    institution: z.enum(INSTITUTION_IDS),
    type: z.enum(ACCOUNT_TYPES),
  })
  .partial();
export type AccountChange = z.infer<typeof AccountChange>;

export const ValueChange = z.strictObject({ amount: MinorAmount });
export type ValueChange = z.infer<typeof ValueChange>;

export const DailyValue = z.object({
  date: IsoDay,
  amount: MinorAmount,
  source: z.enum(DATA_SOURCES),
});
export type DailyValue = z.infer<typeof DailyValue>;

export const Account = z.object({
  id: z.uuid(),
  name: z.string(),
  institution: z.string(),
  type: z.enum(ACCOUNT_TYPES),
  currency: Currency,
  /** The newest value, or null when every value was removed. */
  latest: DailyValue.nullable(),
});
export type Account = z.infer<typeof Account>;

export const Holding = z.object({
  instrumentId: z.uuid(),
  name: z.string(),
  symbol: z.string().nullable(),
  kind: z.enum(INSTRUMENT_KINDS),
  /** Exact decimal text. */
  quantity: z.string(),
  /** In the account's currency; null when the provider does not say. */
  cost: MinorAmount.nullable(),
  value: MinorAmount.nullable(),
});
export type Holding = z.infer<typeof Holding>;

export const AccountList = z.object({ accounts: z.array(Account) });
export const AccountDetail = z.object({
  account: Account,
  /** Newest first. */
  values: z.array(DailyValue),
  holdings: z.array(Holding),
});
export type AccountDetail = z.infer<typeof AccountDetail>;

export const ERROR_CODES = [
  'invalid_request',
  'signed_out',
  'wrong_password',
  'too_many_attempts',
  'not_ready',
  'not_found',
  'date_in_future',
  'cross_origin',
  'http_error',
  'internal_error',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export const ErrorAnswer = z.object({
  error: z.object({ code: z.enum(ERROR_CODES), message: z.string() }),
});
