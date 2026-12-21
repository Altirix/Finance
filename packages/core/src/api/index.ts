import { z } from 'zod';
import { ACCOUNT_TYPES, INSTITUTION_IDS } from '../accounts';
import { isIsoDay } from '../dates';
import { DATA_SOURCES, INSTRUMENT_KINDS, ORDER_SIDES } from '../ledger';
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
/** The currency of the totals. Accounts in another one are left out until rates are stored. */
export const HOME_CURRENCY = 'GBP';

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

/** The sums of growth.ts, in the currency of the account (or in pounds for all of them). */
export const GrowthSummary = z.object({
  /** The first and last day the sums cover. */
  from: IsoDay,
  to: IsoDay,
  /** Each account's value at the start, or its first one when it came later. */
  start: MinorAmount,
  /** Put in less taken out, without the government bonus. */
  paidIn: MinorAmount,
  bonus: MinorAmount,
  /** Dividends and interest. Already part of `gain`. */
  income: MinorAmount,
  /** Fees and taxes, above zero. Already taken off `gain`. */
  costs: MinorAmount,
  gain: MinorAmount,
  /** `start + paidIn + bonus + gain`. */
  value: MinorAmount,
  /** 0.05 is 5% over the whole time, whatever was paid in and when. Null when unknown. */
  returned: z.number().nullable(),
  /** The same as a rate for each year; null for a year or less. */
  yearly: z.number().nullable(),
  /** False when an account has no payment recorded, so a payment looks like growth. */
  hasPayments: z.boolean(),
});
export type GrowthSummary = z.infer<typeof GrowthSummary>;

export const GrowthPoint = z.object({
  date: IsoDay,
  value: MinorAmount,
  /** The starting value and the payments since: what it would be worth with no growth. */
  added: MinorAmount,
});
export type GrowthPoint = z.infer<typeof GrowthPoint>;

export const Growth = z.object({ summary: GrowthSummary, points: z.array(GrowthPoint) });
export type Growth = z.infer<typeof Growth>;

/** The growth of one account; null when it has no value, or is a bank account. */
export const AccountGrowth = z.object({ growth: Growth.nullable() });

export const TotalGrowth = z.object({
  /** Every investment account in pounds together. */
  growth: Growth.nullable(),
  accounts: z.array(z.object({ id: z.uuid(), summary: GrowthSummary })),
});
export type TotalGrowth = z.infer<typeof TotalGrowth>;

/** What one account holds of an instrument. */
export const Position = Holding.extend({
  accountId: z.uuid(),
  accountName: z.string(),
  currency: Currency,
});
export type Position = z.infer<typeof Position>;
export const PositionList = z.object({ positions: z.array(Position) });

export const Order = z.object({
  id: z.uuid(),
  accountName: z.string(),
  side: z.enum(ORDER_SIDES),
  date: IsoDay,
  quantity: z.string(),
  unitPrice: z.string(),
  priceCurrency: Currency,
  /** In the account's currency, fees included. */
  total: MinorAmount,
});
export type Order = z.infer<typeof Order>;

/** What one holding, or several, gained in a tax year (tax-year.ts). */
export const YearGains = z.object({
  year: z.int(),
  /** In ISAs and pensions, where gains are not taxed. The rest is a row of its own. */
  sheltered: z.boolean(),
  /** Made by selling: what the sales brought in, less what those units had cost. */
  realised: MinorAmount,
  /** What the sales brought in, those of unknown cost included. */
  proceeds: MinorAmount,
  dividends: MinorAmount,
  /** Sales left out of `realised`, because orders before them are missing. */
  unknownSales: z.int().min(0),
});
export type YearGains = z.infer<typeof YearGains>;

export const HoldingGains = z.object({
  /** On what is still held; null when a cost or a value is not known. */
  unrealised: MinorAmount.nullable(),
  /** HMRC's share matching gave another cost than the average, so part of the gain moved. */
  matched: z.boolean(),
  /** Newest first. A year in which nothing happened is not here. */
  years: z.array(YearGains),
});
export type HoldingGains = z.infer<typeof HoldingGains>;

/** The gains of every holding in pounds, those sold included. */
export const GainsAnswer = z.object({
  holdings: z.array(
    HoldingGains.extend({ instrumentId: z.uuid(), name: z.string(), held: z.boolean() }),
  ),
  /** Dividends that the provider did not link to a holding. */
  otherDividends: z.array(YearGains),
});
export type GainsAnswer = z.infer<typeof GainsAnswer>;

export const InstrumentDetail = z.object({
  name: z.string(),
  symbol: z.string().nullable(),
  /** Every amount is in it. Accounts in another currency are left out. */
  currency: Currency,
  /** Empty when it was all sold. */
  positions: z.array(Position),
  /** Oldest first. The cost is null on a day that it was not known. */
  history: z.array(z.object({ date: IsoDay, value: MinorAmount, cost: MinorAmount.nullable() })),
  /** Newest first. */
  orders: z.array(Order),
  gains: HoldingGains,
});
export type InstrumentDetail = z.infer<typeof InstrumentDetail>;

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
