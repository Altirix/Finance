import { z } from 'zod';
import { ACCOUNT_TYPES, INSTITUTION_IDS } from '../accounts';
import { FIRST_TAX_YEAR, PENSION_LIMIT_KINDS } from '../allowances';
import { isIsoDay } from '../dates';
import { TAX_BANDS } from '../interest';
import { DATA_SOURCES, ENTRY_KINDS, INSTRUMENT_KINDS, isMoneyOut } from '../ledger';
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
  /** A flexible ISA; false when left out. */
  flexible: z.boolean().optional(),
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
export const AccountDetail = z.object({
  account: Account,
  /** Newest first. */
  values: z.array(DailyValue),
  holdings: z.array(Holding),
});
export type AccountDetail = z.infer<typeof AccountDetail>;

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

const AllowanceAmounts = z.object({ limit: MinorAmount, used: MinorAmount, left: MinorAmount });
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
  interest: z.object({
    band: z.enum(TAX_BANDS).nullable(),
    total: MinorAmount,
    /** Null until the band is given. */
    allowance: AllowanceAmounts.nullable(),
    accounts: z.array(
      z.object({
        id: z.uuid(),
        name: z.string(),
        type: z.enum(ACCOUNT_TYPES),
        amount: MinorAmount,
      }),
    ),
    notCounted: z.int(),
  }),
});
export type AllowanceAnswer = z.infer<typeof AllowanceAnswer>;

export const ERROR_CODES = [
  'invalid_request',
  'signed_out',
  'wrong_password',
  'too_many_attempts',
  'not_ready',
  'not_found',
  'date_in_future',
  'transfer_mismatch',
  'tapered_limit_range',
  'cross_origin',
  'http_error',
  'internal_error',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export const ErrorAnswer = z.object({
  error: z.object({ code: z.enum(ERROR_CODES), message: z.string() }),
});
