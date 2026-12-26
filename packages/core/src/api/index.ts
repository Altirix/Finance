import { z } from 'zod';
import { ACCOUNT_TYPES, INSTITUTION_IDS } from '../accounts';
import { BENCHMARK_IDS } from '../benchmark';
import { BILL_PERIODS } from '../bills';
import { CONNECTION_PROBLEMS } from '../connections';
import { FIRST_TAX_YEAR, PENSION_LIMIT_KINDS } from '../allowances';
import { isIsoDay } from '../dates';
import { GOAL_STATES } from '../goals';
import { TAX_BANDS } from '../interest';
import { DATA_SOURCES, INSTRUMENT_KINDS, isMoneyOut, ORDER_SIDES, ENTRY_KINDS } from '../ledger';
import { isCurrencyCode } from '../money/currency';
import { MAX_MINOR_AMOUNT } from '../money/limits';
import { MIX_PARTS } from '../mix';
import { SECTOR_IDS, STAND_IN_IDS } from '../overlap';
import { SORTED_BY, SPENDING_CATEGORIES } from '../spending';
import { DIVIDEND_PLACES, GAIN_PLACES } from '../tax-return';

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

/** Signing in starts here and goes on at the SSO provider. */
export const SignInStart = z.strictObject({
  /** The path to open once signed in. */
  from: z.string().startsWith('/').max(500),
});
export type SignInStart = z.infer<typeof SignInStart>;

export const SignInStarted = z.object({
  /** The provider's page. The browser goes there. */
  url: z.url({ protocol: /^https?$/ }),
});
export type SignInStarted = z.infer<typeof SignInStarted>;

/** Why the browser came back from the provider without being signed in. */
export const SIGN_IN_PROBLEMS = [
  'cancelled',
  'not_allowed',
  'expired',
  'too_many',
  'unavailable',
  'failed',
] as const;
export type SignInProblem = (typeof SIGN_IN_PROBLEMS)[number];
/** The part of the address that holds it. */
export const SIGN_IN_PROBLEM_PARAM = 'sign-in';

export const SessionState = z.object({
  signedIn: z.boolean(),
  /** The name of the SSO provider, for the button. */
  provider: z.string(),
});
export type SessionState = z.infer<typeof SessionState>;

export const NewAccount = z.strictObject({
  name: AccountName,
  institution: z.enum(INSTITUTION_IDS),
  type: z.enum(ACCOUNT_TYPES),
  currency: Currency,
  /** A flexible ISA; false when left out. */
  flexible: z.boolean().optional(),
  /** The value it starts with. Left out for an account that files fill. */
  value: z.strictObject({ date: IsoDay, amount: MinorAmount }).optional(),
});
export type NewAccount = z.infer<typeof NewAccount>;

/** The currency stays as it is: every stored amount is in it. */
export const AccountChange = z
  .strictObject({
    name: AccountName,
    institution: z.enum(INSTITUTION_IDS),
    type: z.enum(ACCOUNT_TYPES),
    flexible: z.boolean(),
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
  /** An ISA where money taken out can go back in the same tax year without using allowance. */
  flexible: z.boolean(),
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
/** What is not on record of an account, and files of its provider could fill in (gaps.ts). */
export const HistoryGap = z.object({
  /** Units that were bought or sold and are in no order. */
  units: z.array(
    z.object({
      name: z.string(),
      side: z.enum(ORDER_SIDES),
      quantity: z.string(),
      /** The first day that shows it: it happened earlier. Null: nothing tells when. */
      before: IsoDay.nullable(),
    }),
  ),
  /** Holdings whose cost is not known. */
  costs: z.array(z.string()),
  /** Something was bought before any money was paid in. `before` is the first payment, if any. */
  payments: z.object({ before: IsoDay.nullable() }).nullable(),
  /** The person wants no reminder of it. */
  dismissed: z.boolean(),
});
export type HistoryGap = z.infer<typeof HistoryGap>;

export const AccountDetail = z.object({
  account: Account,
  /** Newest first. */
  values: z.array(DailyValue),
  holdings: z.array(Holding),
  /** Null: nothing is missing, or its history is still being read. */
  gap: HistoryGap.nullable(),
});
export type AccountDetail = z.infer<typeof AccountDetail>;

/** The longest key, or list of addresses, that can be typed in. A 4096-bit private key takes most of it. */
export const MAX_CREDENTIAL = 5000;
const Credentials = z.record(z.string().max(40), z.string().trim().min(1).max(MAX_CREDENTIAL));

export const NewConnection = z.strictObject({
  connector: z.string().max(40),
  /** Names the connection, and its account when it reads only one. */
  name: AccountName,
  type: z.enum(ACCOUNT_TYPES),
  credentials: Credentials,
  /** An account that is here already and goes on with this connection; null makes a new one. */
  accountId: z.uuid().nullable(),
});
export type NewConnection = z.infer<typeof NewConnection>;

export const NewCredentials = z.strictObject({ credentials: Credentials });
export type NewCredentials = z.infer<typeof NewCredentials>;

/** Starts a connection with a sign-in at the provider's own site. */
export const NewSignIn = NewConnection.omit({ accountId: true }).extend({
  /** One of the `choices` that the first answer gave, such as a bank. */
  choice: z.string().max(200).nullable(),
});
export type NewSignIn = z.infer<typeof NewSignIn>;

/** The page to go to, or what to choose from first. */
export const SignInStep = z.union([
  z.object({ url: z.url({ protocol: /^https$/ }) }),
  z.object({ choices: z.array(z.string()).min(1) }),
]);
export type SignInStep = z.infer<typeof SignInStep>;

/** What the provider put in the address when it sent the browser back. */
export const SignInReturn = z.strictObject({
  state: z.string().max(200),
  code: z.string().min(1).max(4000),
});
export type SignInReturn = z.infer<typeof SignInReturn>;

/** A provider that can be connected, and what to type in. */
export const ConnectorInfo = z.object({
  id: z.string(),
  name: z.string(),
  usualType: z.enum(ACCOUNT_TYPES),
  /** The institutions whose accounts it reads, by id. */
  reads: z.array(z.string()),
  /** One key reads several accounts, and can find more later. */
  manyAccounts: z.boolean(),
  /** Each account there needs a connection with its own key. */
  keyPerAccount: z.boolean(),
  /** What is typed in is public, such as an address: there is no key to make. */
  keyless: z.boolean(),
  /** Written from the provider's documentation: nobody has read a real account with it yet. */
  untested: z.boolean(),
  /** After typing these in, the person signs in at the provider's own site. */
  signIn: z.boolean(),
  credentials: z.array(z.object({ key: z.string(), label: z.string(), secret: z.boolean() })),
  /** How to make a view-only key, one step a line. */
  steps: z.array(z.string()),
});
export type ConnectorInfo = z.infer<typeof ConnectorInfo>;

export const Connection = z.object({
  id: z.uuid(),
  connector: z.string(),
  name: z.string(),
  accounts: z.array(z.object({ id: z.uuid(), name: z.string() })),
  /** When its accounts were last read, as an ISO instant. */
  lastReadAt: z.string().nullable(),
  /** Why the last read failed, or null. */
  problem: z.enum(CONNECTION_PROBLEMS).nullable(),
  reading: z.boolean(),
});
export type Connection = z.infer<typeof Connection>;

export const ConnectionList = z.object({
  /** False until the server has the key that encrypts credentials. */
  ready: z.boolean(),
  connectors: z.array(ConnectorInfo),
  connections: z.array(Connection),
});
export type ConnectionList = z.infer<typeof ConnectionList>;

/** How many accounts a look for new ones added. */
export const AddedAccounts = z.object({ added: z.int() });
export type AddedAccounts = z.infer<typeof AddedAccounts>;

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

/**
 * The values of a connected account before its first read. No provider gives them, so they are
 * worked out from what it holds, its orders and payments, and daily prices.
 */
export const PastValues = z.object({
  accountId: z.uuid(),
  /** The first day that was worked out. Null: none could be, so far. */
  from: IsoDay.nullable(),
  /** The first day that was read. */
  until: IsoDay,
  /** Holdings without any daily price. Days with one of them have no value. */
  unpriced: z.array(z.string()),
  /** Holdings whose orders do not add up to what is held, so the values are an estimate. */
  estimated: z.array(z.string()),
  /** The cash of these days is not known, so it is not in the values. */
  withoutCash: z.boolean(),
});
export type PastValues = z.infer<typeof PastValues>;

export const Growth = z.object({ summary: GrowthSummary, points: z.array(GrowthPoint) });
export type Growth = z.infer<typeof Growth>;

/** The growth of one account; null when it has no value, or is a bank account. */
export const AccountGrowth = z.object({
  growth: Growth.nullable(),
  /** Null: every value was read or typed in, or none of the period is before the first read. */
  past: PastValues.nullable(),
});
export type AccountGrowth = z.infer<typeof AccountGrowth>;

/** Everything owned and owed on a day, both above zero. */
export const WorthPoint = z.object({ date: IsoDay, owned: MinorAmount, owed: MinorAmount });
export type WorthPoint = z.infer<typeof WorthPoint>;

export const TotalGrowth = z.object({
  /** Every investment account in pounds together. */
  growth: Growth.nullable(),
  accounts: z.array(z.object({ id: z.uuid(), summary: GrowthSummary })),
  /** Every account in pounds, bank accounts, homes and debts too (net-worth.ts). */
  worth: z.array(WorthPoint),
  past: z.array(PastValues),
});
export type TotalGrowth = z.infer<typeof TotalGrowth>;

/** Accounts beside the same payments in an index fund (benchmark.ts). */
export const ComparisonSummary = z.object({
  /** The first and last day of a recorded value that the index has a price for. */
  from: IsoDay,
  to: IsoDay,
  value: MinorAmount,
  /** What the starting value and the payments since would be worth in the index. */
  indexValue: MinorAmount,
  /** As in `GrowthSummary`: whatever was paid in and when. Both are worked out the same way. */
  returned: z.number().nullable(),
  indexReturned: z.number().nullable(),
  hasPayments: z.boolean(),
});
export type ComparisonSummary = z.infer<typeof ComparisonSummary>;

export const Comparison = z.object({
  summary: ComparisonSummary,
  points: z.array(z.object({ date: IsoDay, value: MinorAmount, indexValue: MinorAmount })),
});
export type Comparison = z.infer<typeof Comparison>;

export const BenchmarkChange = z.strictObject({ benchmark: z.enum(BENCHMARK_IDS) });
export type BenchmarkChange = z.infer<typeof BenchmarkChange>;

export const BenchmarkAnswer = z.object({
  benchmark: z.enum(BENCHMARK_IDS),
  /** False: the server has no key for the price service. */
  ready: z.boolean(),
  /** The first day the index has a price for; null when there are no prices yet. */
  pricesFrom: IsoDay.nullable(),
  /** Every investment account in pounds together. Null: no day has both a value and a price. */
  total: Comparison.nullable(),
  accounts: z.array(z.object({ id: z.uuid(), name: z.string(), summary: ComparisonSummary })),
});
export type BenchmarkAnswer = z.infer<typeof BenchmarkAnswer>;

/** What one account holds of an instrument. */
export const Position = Holding.extend({
  accountId: z.uuid(),
  accountName: z.string(),
  currency: Currency,
});
export type Position = z.infer<typeof Position>;
export const PositionList = z.object({ positions: z.array(Position) });

/** What is inside the funds, over all accounts in pounds (overlap.ts). */
export const OverlapAnswer = z.object({
  /** Everything that could be looked through, and how much of it was. */
  total: MinorAmount,
  known: MinorAmount,
  /** The largest first, as in every list here. */
  companies: z.array(
    z.object({
      name: z.string(),
      country: z.string().nullable(),
      amount: MinorAmount,
      /** How many funds, shares and accounts it is in. */
      parts: z.int(),
    }),
  ),
  countries: z.array(z.object({ country: z.string().nullable(), amount: MinorAmount })),
  sectors: z.array(z.object({ sector: z.enum(SECTOR_IDS), amount: MinorAmount })),
  /** Two funds, and the part of them that is in the same companies. */
  pairs: z.array(z.object({ a: z.string(), b: z.string(), percent: z.int() })),
  /** The funds, and the accounts with a value only. Shares need no list. */
  parts: z.array(
    z.object({
      id: z.uuid(),
      of: z.enum(['holding', 'account']),
      name: z.string(),
      value: MinorAmount,
      standIn: z.enum(STAND_IN_IDS).nullable(),
      /** The day of the list that was used; null when there is none. */
      asOf: IsoDay.nullable(),
      /** The list is still to be read. */
      waiting: z.boolean(),
    }),
  ),
});
export type OverlapAnswer = z.infer<typeof OverlapAnswer>;

export const StandInChange = z.strictObject({
  of: z.enum(['holding', 'account']),
  id: z.uuid(),
  standIn: z.enum(STAND_IN_IDS).nullable(),
});
export type StandInChange = z.infer<typeof StandInChange>;

const WholePercent = z.int().min(0).max(100);
/** The split the person wants, in percent (mix.ts). */
export const MixTarget = z
  .strictObject({
    shares: WholePercent,
    bonds: WholePercent,
    cash: WholePercent,
    crypto: WholePercent,
  })
  .refine((target) => MIX_PARTS.reduce((sum, part) => sum + target[part], 0) === 100);
export type MixTarget = z.infer<typeof MixTarget>;

/** Null: no target. */
export const MixTargetChange = z.strictObject({ target: MixTarget.nullable() });
export type MixTargetChange = z.infer<typeof MixTargetChange>;

/** What everything in pounds that is invested or saved is in. */
export const MixAnswer = z.object({
  amounts: z.object({
    shares: MinorAmount,
    bonds: MinorAmount,
    cash: MinorAmount,
    crypto: MinorAmount,
  }),
  /** Funds and pensions that no list is known for. In none of the amounts. */
  unsorted: MinorAmount,
  target: MixTarget.nullable(),
});
export type MixAnswer = z.infer<typeof MixAnswer>;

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

/** What one holding, or several, gained in a tax year (allowances.ts). */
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

const MAX_AT_ONCE = 100;
const PositiveAmount = MinorAmount.min(1);

/** The values of several accounts on one day. */
export const NewValues = z.strictObject({
  date: IsoDay,
  values: z
    .array(z.strictObject({ accountId: z.uuid(), amount: MinorAmount }))
    .min(1)
    .max(MAX_AT_ONCE)
    .refine((all) => new Set(all.map((v) => v.accountId)).size === all.length, 'Name each once'),
});
export type NewValues = z.infer<typeof NewValues>;

const signFits = (p: { kind: (typeof ENTRY_KINDS)[number]; amount: number }) =>
  p.amount !== 0 && p.amount < 0 === isMoneyOut(p.kind);
const PaymentFacts = z.strictObject({
  kind: z.enum(ENTRY_KINDS),
  /** Above zero into the account, below zero out of it. */
  amount: MinorAmount,
});

/** Payments made together on one day, such as yours, your employer's and the tax relief. */
export const NewPayments = z.strictObject({
  date: IsoDay,
  payments: z
    .array(PaymentFacts.refine(signFits, 'The sign does not fit the kind'))
    .min(1)
    .max(ENTRY_KINDS.length),
});
export type NewPayments = z.infer<typeof NewPayments>;

export const PaymentChange = PaymentFacts.extend({ date: IsoDay }).refine(
  signFits,
  'The sign does not fit the kind',
);
export type PaymentChange = z.infer<typeof PaymentChange>;

export const Payment = z.object({
  id: z.uuid(),
  kind: z.enum(ENTRY_KINDS),
  date: IsoDay,
  amount: MinorAmount,
  note: z.string().nullable(),
  source: z.enum(DATA_SOURCES),
  /** False for one that a connection or file gave: the next read would bring it back. */
  removable: z.boolean(),
  /** The account at the other side of a transfer. */
  counterpart: z.object({ accountId: z.uuid(), name: z.string() }).nullable(),
});
export type Payment = z.infer<typeof Payment>;
/** Newest first. */
export const PaymentList = z.object({ payments: z.array(Payment) });

export const MAX_TRANSFER_NOTE = 60;
const TransferSide = z.strictObject({ accountId: z.uuid(), date: IsoDay }).nullable();

/** A move between providers. A side that is null is an account that is not in this app. */
export const NewTransfer = z
  .strictObject({
    from: TransferSide,
    to: TransferSide,
    amount: PositiveAmount,
    /** Who the other side is, when it is not here. */
    note: z.string().trim().min(1).max(MAX_TRANSFER_NOTE).nullable(),
    /** The whole account moved, so it is worth nothing from that day on. */
    emptied: z.boolean(),
  })
  .refine((t) => t.from !== null || t.to !== null, 'Name an account')
  .refine((t) => t.from?.accountId !== t.to?.accountId, 'Name two different accounts')
  .refine((t) => t.from === null || t.to === null || t.from.date <= t.to.date, {
    message: 'It cannot arrive before it left',
    path: ['to', 'date'],
  });
export type NewTransfer = z.infer<typeof NewTransfer>;

export const TaxYear = z.coerce.number().int().min(FIRST_TAX_YEAR).max(2100);

/** What the person says about a tax year. It replaces what was stored for it. */
export const TaxYearChange = z
  .strictObject({
    pensionLimit: z.enum(PENSION_LIMIT_KINDS),
    taperedLimit: MinorAmount.min(0).nullable(),
    pensionTotal: MinorAmount.min(0).nullable(),
  })
  .refine((f) => (f.pensionLimit === 'tapered') === (f.taperedLimit !== null), {
    message: 'Give the limit when it is tapered, and only then',
    path: ['taperedLimit'],
  });
export type TaxYearChange = z.infer<typeof TaxYearChange>;

/** Null takes back what was said. */
export const TaxBandChange = z.strictObject({ band: z.enum(TAX_BANDS).nullable() });
export type TaxBandChange = z.infer<typeof TaxBandChange>;

/** Losses of earlier years to use in this one. Null: work it out from the sales here. */
export const EarlierLossesChange = z.strictObject({ amount: MinorAmount.min(0).nullable() });
export type EarlierLossesChange = z.infer<typeof EarlierLossesChange>;

const AllowanceAmounts = z.object({ limit: MinorAmount, used: MinorAmount, left: MinorAmount });
const TaxEstimated = z
  .object({
    amount: MinorAmount,
    parts: z.array(z.object({ rate: z.int(), taxable: MinorAmount })),
  })
  /** Null until the band is given. */
  .nullable();
/** What accounts paid out in the year, the most first (income.ts). */
const Income = z.object({
  total: MinorAmount,
  accounts: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      type: z.enum(ACCOUNT_TYPES),
      amount: MinorAmount,
    }),
  ),
  notCounted: z.int(),
});
const SaleFacts = z.object({
  instrumentId: z.uuid(),
  name: z.string(),
  date: IsoDay,
  quantity: z.string(),
  proceeds: MinorAmount,
});
/** The sums of capital-gains.ts, which explains each. */
const CapitalGains = z.object({
  sales: z.array(SaleFacts.extend({ cost: MinorAmount })),
  unknownSales: z.array(SaleFacts),
  proceeds: MinorAmount,
  costs: MinorAmount,
  gains: MinorAmount,
  losses: MinorAmount,
  exempt: AllowanceAmounts,
  earlier: z.object({ losses: MinorAmount, given: z.boolean(), used: MinorAmount }),
  taxable: MinorAmount,
  carriedForward: MinorAmount,
  tax: TaxEstimated,
  mustReport: z.enum(['gains', 'proceeds']).nullable(),
  /** Accounts in another currency that sold something in the year, which is not counted. */
  notCounted: z.int(),
});
export const AllowanceAnswer = z.object({
  /** The years that can be opened, newest first. */
  years: z.array(z.int()),
  facts: z.object({
    pensionLimit: z.enum(PENSION_LIMIT_KINDS),
    taperedLimit: MinorAmount.nullable(),
    pensionTotal: MinorAmount.nullable(),
  }),
  summary: z.object({
    year: z.int(),
    limitsKnown: z.boolean(),
    notCounted: z.int(),
    isa: AllowanceAmounts.extend({
      accounts: z.array(
        z.object({
          id: z.uuid(),
          name: z.string(),
          type: z.enum(ACCOUNT_TYPES),
          used: MinorAmount,
        }),
      ),
    }),
    lifetime: AllowanceAmounts.extend({
      bonusReceived: MinorAmount,
      bonusDue: MinorAmount,
    }).nullable(),
    pension: AllowanceAmounts.extend({
      limitKind: z.enum(PENSION_LIMIT_KINDS),
      totalGiven: z.boolean(),
      own: MinorAmount,
      employer: MinorAmount,
      relief: MinorAmount,
      carried: z.array(
        z.object({
          year: z.int(),
          total: MinorAmount.nullable(),
          recorded: MinorAmount,
          unused: MinorAmount,
        }),
      ),
      leftWithCarried: MinorAmount,
    }),
  }),
  interest: Income.extend({
    band: z.enum(TAX_BANDS).nullable(),
    /** Null until the band is given. */
    allowance: AllowanceAmounts.nullable(),
  }),
  dividends: Income.extend({ allowance: AllowanceAmounts, tax: TaxEstimated }),
  capitalGains: CapitalGains,
  /** The same dividends and sales, split as a tax return asks for them (tax-return.ts). */
  taxReturn: z.object({
    dividends: z.array(
      z.object({
        place: z.enum(DIVIDEND_PLACES),
        amount: MinorAmount,
        payers: z.array(z.string()),
      }),
    ),
    gains: z.array(
      z.object({
        place: z.enum(GAIN_PLACES),
        disposals: z.int(),
        proceeds: MinorAmount,
        costs: MinorAmount,
        gains: MinorAmount,
        losses: MinorAmount,
      }),
    ),
  }),
});
export type AllowanceAnswer = z.infer<typeof AllowanceAnswer>;
/** What a file import did, or would do when it is only a preview. */
/** A holding by the name in a file, and the one it is the same as. Null: one of its own. */
export const ImportName = z.strictObject({
  name: z.string().max(500),
  into: z.uuid().nullable(),
});
export type ImportName = z.infer<typeof ImportName>;

export const ImportReport = z.object({
  files: z.array(
    z.object({
      name: z.string(),
      /** Such as "AJ Bell transaction history". */
      kind: z.string(),
      from: IsoDay.nullable(),
      to: IsoDay.nullable(),
      /** Rows that are left out because the app does not know their kind. */
      skipped: z.array(z.object({ line: z.int(), text: z.string() })),
    }),
  ),
  /** `known`: already stored, so nothing is added. */
  orders: z.object({ added: z.int(), known: z.int() }),
  /** `typed`: left out, because the same payment was typed in by hand. */
  cashFlows: z.object({ added: z.int(), known: z.int(), typed: z.int() }),
  /** What the account holds after the import, from all orders stored. */
  holdings: z.array(z.object({ name: z.string(), quantity: z.string() })),
  /** Sold more than was bought: orders from before the files are missing. */
  incomplete: z.array(z.string()),
  /** On an account that a connection reads: the names it does not know, and what they stand for. */
  names: z.array(ImportName),
  /** What those names can stand for: everything the connection gave. */
  known: z.array(z.object({ instrumentId: z.uuid(), name: z.string() })),
  /** What is still missing after the import. */
  gap: HistoryGap.nullable(),
});
export type ImportReport = z.infer<typeof ImportReport>;

/** All files of one import together. */
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_FILES = 20;

/** Where a price service finds the price of an instrument. */
export const PriceListing = z.strictObject({
  /** The service's code, such as "EXWD.LSE". */
  code: z.string().regex(/^[\w.&-]{1,40}$/),
  name: z.string().max(200),
  /** As the service quotes it: GBX is pence. */
  currency: z.string().regex(/^[A-Z]{3}$/),
  isin: z.string().max(12).nullable(),
});
export type PriceListing = z.infer<typeof PriceListing>;

export const AccountPrices = z.object({
  /** False: the server has no key for the price service. */
  ready: z.boolean(),
  /** What the account holds and where its price comes from. */
  items: z.array(
    z.object({
      instrumentId: z.uuid(),
      name: z.string(),
      listing: z.string().nullable(),
      latest: z.object({ date: IsoDay, price: z.string(), currency: Currency }).nullable(),
    }),
  ),
});
export type AccountPrices = z.infer<typeof AccountPrices>;
export const ListingSearch = z.object({ listings: z.array(PriceListing) });
/** Another instrument here with the same ISIN, which is then the same fund under another name. */
export const ListingChosen = z.object({
  same: z.object({ instrumentId: z.uuid(), name: z.string() }).nullable(),
});
export type ListingChosen = z.infer<typeof ListingChosen>;
export const JoinInstruments = z.strictObject({ into: z.uuid() });

const PaidYears = z.array(
  z.object({
    year: z.int(),
    own: MinorAmount,
    employer: MinorAmount,
    relief: MinorAmount,
    bonus: MinorAmount,
    out: MinorAmount,
    transferIn: MinorAmount,
    transferOut: MinorAmount,
  }),
);
/** What was put in and taken out in each tax year, newest first (paid.ts). */
export const PaidHistoryAnswer = z.object({
  total: PaidYears,
  accounts: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      type: z.enum(ACCOUNT_TYPES),
      currency: Currency,
      years: PaidYears,
    }),
  ),
});

const SAVER_RATE = /^\d{1,2}(\.\d{1,2})?$/;
const SaverRate = z.string().regex(SAVER_RATE, 'Use a percentage such as 6.25');
const PoundsIn = MinorAmount.min(0);
export const MAX_TERM_MONTHS = 60;
/** More than anyone has open, and few enough to plan in a moment. */
export const MAX_SAVERS = 30;

/** Where the money for regular savers is, and how its interest is taxed (savers.ts). */
export const SaverMoneyInput = z.strictObject({
  available: PoundsIn,
  monthly: PoundsIn,
  easyRate: SaverRate,
  easyTaxFree: z.boolean(),
  taxBand: z.enum(TAX_BANDS).nullable(),
});
export type SaverMoneyInput = z.infer<typeof SaverMoneyInput>;

export const SaverInput = z
  .strictObject({
    name: AccountName,
    rate: SaverRate,
    monthlyMax: MinorAmount.min(1),
    monthlyMin: PoundsIn,
    withdrawals: z.boolean(),
    termMonths: z.int().min(1).max(MAX_TERM_MONTHS),
    opened: z
      .strictObject({
        endsOn: IsoDay,
        balance: PoundsIn,
        paidMonth: z
          .string()
          .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
          .nullable(),
      })
      .nullable(),
  })
  .refine((s) => s.monthlyMin <= s.monthlyMax, { path: ['monthlyMin'] });
export type SaverInput = z.infer<typeof SaverInput>;

export const SaversAnswer = z.object({
  /** Null: not given yet. */
  money: SaverMoneyInput.nullable(),
  savers: z.array(SaverInput.safeExtend({ id: z.uuid() })),
});
export type SaversAnswer = z.infer<typeof SaversAnswer>;

/** A calendar month, such as "2026-12". */
export const IsoMonth = z.string().regex(/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/);

const Category = z.enum(SPENDING_CATEGORIES);
/** Part of a bank's text for a payment. */
export const MAX_MATCH_TEXT = 80;
const MatchText = z.string().trim().min(2).max(MAX_MATCH_TEXT);

/** Null: sort it by the rules again. */
export const PaymentCategoryChange = z.strictObject({ category: Category.nullable() });
export type PaymentCategoryChange = z.infer<typeof PaymentCategoryChange>;

export const CategoryRuleInput = z.strictObject({ text: MatchText, category: Category });
export type CategoryRuleInput = z.infer<typeof CategoryRuleInput>;
export const CategoryRuleList = z.object({
  rules: z.array(CategoryRuleInput.extend({ id: z.uuid() })),
});
export type CategoryRuleList = z.infer<typeof CategoryRuleList>;

/** One month of the bank accounts in pounds (spending.ts). */
export const SpendingAnswer = z.object({
  /** The months that can be opened, newest first. Empty: no payment was read yet. */
  months: z.array(IsoMonth),
  month: IsoMonth,
  spent: MinorAmount,
  income: MinorAmount,
  categories: z.array(
    z.object({ category: Category.nullable(), amount: MinorAmount, count: z.int() }),
  ),
  /**
   * The month before, up to the same day when `month` is still running. Null: the payments do not
   * go back to its start.
   */
  before: z.object({ month: IsoMonth, spent: MinorAmount }).nullable(),
  /** Newest first. */
  payments: z.array(
    z.object({
      id: z.uuid(),
      accountId: z.uuid(),
      accountName: z.string(),
      date: IsoDay,
      amount: MinorAmount,
      payee: z.string(),
      detail: z.string().nullable(),
      category: Category.nullable(),
      sortedBy: z.enum(SORTED_BY).nullable(),
    }),
  ),
  /** Accounts in another currency with payments, which are left out. */
  notCounted: z.int(),
});
export type SpendingAnswer = z.infer<typeof SpendingAnswer>;

export const BillInput = z.strictObject({
  accountId: z.uuid(),
  name: AccountName,
  /** Below zero for a bill, above zero for money that comes in. */
  amount: MinorAmount.refine((amount) => amount !== 0, 'Give an amount'),
  every: z.enum(BILL_PERIODS),
  startsOn: IsoDay,
  text: MatchText,
});
export type BillInput = z.infer<typeof BillInput>;

/** Bills and what the accounts should hold after them (bills.ts). */
export const BillsAnswer = z.object({
  /** The accounts that pay a bill. */
  accounts: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      currency: Currency,
      balance: z.object({ date: IsoDay, amount: MinorAmount }).nullable(),
      upcoming: z.array(
        z.object({
          billId: z.uuid(),
          date: IsoDay,
          amount: MinorAmount,
          after: MinorAmount.nullable(),
        }),
      ),
    }),
  ),
  bills: z.array(
    BillInput.extend({
      id: z.uuid(),
      last: z.object({ date: IsoDay, amount: MinorAmount }).nullable(),
    }),
  ),
  /** Found in the payments, and not a bill yet. */
  found: z.array(BillInput),
});
export type BillsAnswer = z.infer<typeof BillsAnswer>;

const OfConnection = { connectionId: z.uuid(), name: z.string() };
const LeftUntil = { left: MinorAmount, date: IsoDay };

/** What to do something about soon, the most urgent first (reminders.ts). */
export const ReminderList = z.object({
  reminders: z.array(
    z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('connection_stopped'), ...OfConnection }),
      z.object({ kind: z.literal('sign_in_ending'), ...OfConnection, date: IsoDay }),
      z.object({
        kind: z.literal('bill_short'),
        accountId: z.uuid(),
        account: z.string(),
        bill: z.string(),
        short: MinorAmount,
        currency: Currency,
        date: IsoDay,
      }),
      z.object({
        kind: z.literal('saver_ending'),
        saverId: z.uuid(),
        name: z.string(),
        date: IsoDay,
      }),
      z.object({
        kind: z.literal('history_missing'),
        accountId: z.uuid(),
        account: z.string(),
      }),
      z.object({ kind: z.enum(['isa_left', 'lifetime_isa_left']), ...LeftUntil }),
    ]),
  ),
});
export type ReminderList = z.infer<typeof ReminderList>;
/** Someone under 18 has no pension of their own to plan, and nobody passes the last age. */
const Age = z.int().min(18).max(110);
/** Above this the futures say nothing: no mix of investments grows or swings that much. */
export const MAX_FORECAST_GROWTH = 20;
export const MAX_FORECAST_SWING = 60;
const PercentTo = (max: number) => SaverRate.refine((text) => Number(text) <= max);

/** What the forecast needs to know (forecast.ts). */
export const ForecastInput = z
  .strictObject({
    bornOn: IsoDay,
    stopAge: Age,
    untilAge: Age,
    spending: PoundsIn,
    pensionMonthly: PoundsIn,
    otherMonthly: PoundsIn,
    statePension: PoundsIn,
    statePensionAge: Age,
    pensionAge: Age,
    growth: PercentTo(MAX_FORECAST_GROWTH),
    swing: PercentTo(MAX_FORECAST_SWING),
    countSavings: z.boolean(),
    countCrypto: z.boolean(),
    scottishTax: z.boolean(),
  })
  .refine((plan) => plan.stopAge < plan.untilAge, { path: ['untilAge'] });
export type ForecastInput = z.infer<typeof ForecastInput>;

/** Null: not given yet. */
export const ForecastAnswer = z.object({ plan: ForecastInput.nullable() });
export type ForecastAnswer = z.infer<typeof ForecastAnswer>;

/** A yearly charge in percent. Funds give it with up to three places, such as 0.055. */
const ChargeRate = z.string().regex(/^\d{1,2}(\.\d{1,3})?$/, 'Use a percentage such as 0.22');

/** Null: back to the fee the platform publishes, if this app knows it (fees.ts). */
export const AccountFeeChange = z.strictObject({
  fee: z.strictObject({ rate: ChargeRate, most: PoundsIn.nullable(), fixed: PoundsIn }).nullable(),
});
export type AccountFeeChange = z.infer<typeof AccountFeeChange>;

/** Null: not known. */
export const FundChargeChange = z.strictObject({ charge: ChargeRate.nullable() });
export type FundChargeChange = z.infer<typeof FundChargeChange>;

/** What the yearly cost is worked out from (fees.ts explains each). */
export const FeesAnswer = z.object({
  accounts: z.array(
    Account.extend({
      holdings: z.array(
        Holding.pick({ instrumentId: true, name: true, kind: true, value: true }).extend({
          charge: z.string().nullable(),
        }),
      ),
      fee: AccountFeeChange.shape.fee,
      charged: MinorAmount,
      dealing: MinorAmount,
    }),
  ),
});
export type FeesAnswer = z.infer<typeof FeesAnswer>;

/** The most that a goal can count on in a year. */
export const MAX_GOAL_GROWTH = 20;

export const GoalInput = z.strictObject({
  name: AccountName,
  target: MinorAmount.min(1),
  date: IsoDay,
  growth: PercentTo(MAX_GOAL_GROWTH),
});
export type GoalInput = z.infer<typeof GoalInput>;
/** Null takes the goal away. */
export const GoalChange = z.strictObject({ goal: GoalInput.nullable() });

/** The goals with how far each one is, the first to come due first (goals.ts). */
export const GoalList = z.object({
  goals: z.array(
    GoalInput.extend({
      accountId: z.uuid(),
      currency: Currency,
      state: z.enum(GOAL_STATES),
      value: MinorAmount,
      pace: MinorAmount.nullable(),
      expected: MinorAmount.nullable(),
      needed: MinorAmount.nullable(),
      own: MinorAmount.nullable(),
      aboveLimit: z.boolean(),
    }),
  ),
});
export type GoalList = z.infer<typeof GoalList>;

export const ERROR_CODES = [
  ...CONNECTION_PROBLEMS,
  'connections_off',
  'sign_in_expired',
  'already_connected',
  'cannot_link',
  'other_account',
  'invalid_request',
  'signed_out',
  'sso_unavailable',
  'too_many_attempts',
  'not_found',
  'date_in_future',
  'transfer_mismatch',
  'tapered_limit_range',
  'too_many_savers',
  'file_problem',
  'account_connected',
  'prices_unavailable',
  'cross_origin',
  'http_error',
  'internal_error',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export const ErrorAnswer = z.object({
  error: z.object({ code: z.enum(ERROR_CODES), message: z.string() }),
});
