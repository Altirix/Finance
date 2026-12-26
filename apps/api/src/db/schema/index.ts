import type {
  AccountType,
  BenchmarkId,
  BillPeriod,
  CashFlowKind,
  DataSource,
  FundLine,
  InstrumentKind,
  OrderSide,
  ShareMoveKind,
  PensionLimitKind,
  SpendingCategory,
  StandInId,
  TaxBand,
} from '@finance/core';
import {
  ACCOUNT_TYPES,
  BENCHMARK_IDS,
  BILL_PERIODS,
  CASH_FLOW_KINDS,
  DATA_SOURCES,
  INSTRUMENT_KINDS,
  ORDER_SIDES,
  PENSION_LIMIT_KINDS,
  SHARE_MOVE_KINDS,
  SPENDING_CATEGORIES,
  STAND_IN_IDS,
  TAX_BANDS,
} from '@finance/core';
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  date,
  index,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/*
 * Rules that hold in every table (docs/data-model.md explains them):
 *
 * - `*_minor` is money: an integer in minor units (pence) of the ACCOUNT's currency.
 * - quantities, unit prices and rates are numeric(38, 18), read as text, never as a number.
 *   A unit price is in major units: UK shares quoted in pence (GBX) are divided by 100 first.
 * - a `date` is a London day.
 */

const minor = (name: string) => bigint(name, { mode: 'number' });
const decimal = (name: string) => numeric(name, { precision: 38, scale: 18 });
const instant = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const day = (name: string) => date(name, { mode: 'string' });
const oneOf = (column: AnyPgColumn, values: readonly string[]) =>
  sql`${column} in (${sql.raw(values.map((v) => `'${v}'`).join(', '))})`;
const currencyShape = (column: AnyPgColumn) => sql`${column} ~ '^[A-Z]{3}$'`;

/** A signed-in browser. Who may sign in is up to the SSO provider, so no person is stored. */
export const sessions = pgTable('sessions', {
  /** SHA-256 of the cookie's token, so a copy of the database opens no session. */
  tokenHash: text('token_hash').primaryKey(),
  createdAt: instant('created_at').notNull(),
  expiresAt: instant('expires_at').notNull(),
});

/** A login or key that reads one or more accounts. The connector is in src/providers. */
export const connections = pgTable('connections', {
  id: uuid('id').primaryKey().defaultRandom(),
  connector: text('connector').notNull(),
  label: text('label').notNull(),
  /** Encrypted by the app before it is stored. Never plain text, never logged, never sent out. */
  sealedCredentials: text('sealed_credentials'),
  /** Where the next read starts; only the connector understands it. */
  cursor: jsonb('cursor').$type<unknown>(),
  lastSyncedAt: instant('last_synced_at'),
  /** A `ConnectorError` kind, or null after a good read. */
  lastProblem: text('last_problem'),
  /** When the sign-in at the provider ends. Null: it does not end, or the provider does not say. */
  accessEndsAt: instant('access_ends_at'),
  createdAt: instant('created_at').notNull().defaultNow(),
});

export const accounts = pgTable(
  'accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    /** Who holds the money (INSTITUTIONS in @finance/core). */
    institution: text('institution').notNull(),
    type: text('type').$type<AccountType>().notNull(),
    /** Fixed once made: every amount of the account is in it. */
    currency: text('currency').notNull(),
    /** A flexible ISA: money taken out can go back in the same tax year. */
    flexible: boolean('flexible').notNull().default(false),
    /** Null: kept by hand or from files. */
    connectionId: uuid('connection_id').references(() => connections.id, { onDelete: 'set null' }),
    /** The provider's own id of the account. */
    externalId: text('external_id'),
    /** The day `holdings` shows, so an older file never replaces a newer list. */
    holdingsOn: day('holdings_on'),
    /** The missing history that the person wants no reminder of (db/gaps.ts). */
    gapDismissed: text('gap_dismissed'),
    createdAt: instant('created_at').notNull().defaultNow(),
  },
  (t) => [
    unique('accounts_connection_external').on(t.connectionId, t.externalId),
    check('accounts_type', oneOf(t.type, ACCOUNT_TYPES)),
    check('accounts_currency', currencyShape(t.currency)),
  ],
);

const accountId = () =>
  uuid('account_id')
    .notNull()
    .references(() => accounts.id, { onDelete: 'cascade' });

/** A fund, share or coin, once for all accounts that hold it. */
export const instruments = pgTable(
  'instruments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** `isin:GB00…`, `crypto:BTC` or `<connector>:<its id>` (src/providers/instrument-key.ts). */
    key: text('key').notNull().unique(),
    kind: text('kind').$type<InstrumentKind>().notNull(),
    name: text('name').notNull(),
    symbol: text('symbol'),
    isin: text('isin'),
  },
  (t) => [check('instruments_kind', oneOf(t.kind, INSTRUMENT_KINDS))],
);

/** Another key of an instrument, after two names turned out to be one fund. */
export const instrumentAliases = pgTable(
  'instrument_aliases',
  {
    key: text('key').primaryKey(),
    instrumentId: uuid('instrument_id')
      .notNull()
      .references(() => instruments.id, { onDelete: 'cascade' }),
  },
  (t) => [index('instrument_aliases_instrument').on(t.instrumentId)],
);

const instrumentId = () =>
  uuid('instrument_id')
    .notNull()
    .references(() => instruments.id);

/** What an account holds now. */
export const holdings = pgTable(
  'holdings',
  {
    accountId: accountId(),
    instrumentId: instrumentId(),
    quantity: decimal('quantity').notNull(),
    /** What was paid for the quantity held; null when unknown. */
    costMinor: minor('cost_minor'),
    valueMinor: minor('value_minor'),
  },
  (t) => [
    primaryKey({ columns: [t.accountId, t.instrumentId] }),
    index('holdings_instrument').on(t.instrumentId),
  ],
);

/** What an account held at the end of each day it was read. */
export const holdingValues = pgTable(
  'holding_values',
  {
    accountId: accountId(),
    instrumentId: instrumentId(),
    date: day('date').notNull(),
    quantity: decimal('quantity').notNull(),
    costMinor: minor('cost_minor'),
    valueMinor: minor('value_minor'),
  },
  (t) => [
    primaryKey({ columns: [t.accountId, t.date, t.instrumentId] }),
    index('holding_values_instrument').on(t.instrumentId, t.date),
  ],
);

/** The cash in an account at the end of a day, where a file says so. */
export const cashBalances = pgTable(
  'cash_balances',
  {
    accountId: accountId(),
    date: day('date').notNull(),
    amountMinor: minor('amount_minor').notNull(),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.date] })],
);

/** The whole account's value at the end of a day, cash included. */
export const dailyValues = pgTable(
  'daily_values',
  {
    accountId: accountId(),
    date: day('date').notNull(),
    valueMinor: minor('value_minor').notNull(),
    /** The part of the value that is not invested; null when unknown. */
    cashMinor: minor('cash_minor'),
    source: text('source').$type<DataSource>().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.accountId, t.date] }),
    check('daily_values_source', oneOf(t.source, DATA_SOURCES)),
  ],
);

export const orders = pgTable(
  'orders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    accountId: accountId(),
    instrumentId: instrumentId(),
    /** Unique in the account: the provider's order id, so a second read or file adds nothing. */
    ref: text('ref').notNull(),
    side: text('side').$type<OrderSide>().notNull(),
    executedAt: instant('executed_at').notNull(),
    quantity: decimal('quantity').notNull(),
    unitPrice: decimal('unit_price').notNull(),
    priceCurrency: text('price_currency').notNull(),
    /** What it cost (buy) or brought in (sell), fees included. Never below zero. */
    totalMinor: minor('total_minor').notNull(),
    /** The part of the total that was fees and taxes; null when unknown. */
    feesMinor: minor('fees_minor'),
    source: text('source').$type<DataSource>().notNull(),
  },
  (t) => [
    unique('orders_account_ref').on(t.accountId, t.ref),
    index('orders_account_time').on(t.accountId, t.executedAt),
    index('orders_instrument').on(t.instrumentId),
    check('orders_side', oneOf(t.side, ORDER_SIDES)),
    check('orders_source', oneOf(t.source, DATA_SOURCES)),
    check('orders_currency', currencyShape(t.priceCurrency)),
    check('orders_amounts', sql`${t.quantity} > 0 and ${t.totalMinor} >= 0`),
  ],
);

/** Units that came or went without money: a share split, or one side of a merger. */
export const shareMoves = pgTable(
  'share_moves',
  {
    accountId: accountId(),
    /** Unique in the account, as in `orders`. */
    ref: text('ref').notNull(),
    instrumentId: instrumentId(),
    kind: text('kind').$type<ShareMoveKind>().notNull(),
    date: day('date').notNull(),
    /** Above zero came in, below zero went out. */
    quantity: decimal('quantity').notNull(),
    source: text('source').$type<DataSource>().notNull().default('connection'),
  },
  (t) => [
    primaryKey({ columns: [t.accountId, t.ref] }),
    index('share_moves_instrument').on(t.instrumentId),
    check('share_moves_kind', oneOf(t.kind, SHARE_MOVE_KINDS)),
    check('share_moves_source', oneOf(t.source, DATA_SOURCES)),
    check('share_moves_quantity', sql`${t.quantity} <> 0`),
  ],
);

/** Money in and out of an account that is not an order: payments, transfers, dividends, fees. */
export const cashFlows = pgTable(
  'cash_flows',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    accountId: accountId(),
    ref: text('ref').notNull(),
    kind: text('kind').$type<CashFlowKind>().notNull(),
    /** Decides the tax year. */
    date: day('date').notNull(),
    /** Above zero into the account, below zero out of it. */
    amountMinor: minor('amount_minor').notNull(),
    /** What paid a dividend. */
    instrumentId: uuid('instrument_id').references(() => instruments.id),
    /** The other side of a transfer between two of the accounts here. */
    counterpartId: uuid('counterpart_id').references((): AnyPgColumn => cashFlows.id, {
      onDelete: 'set null',
    }),
    note: text('note'),
    source: text('source').$type<DataSource>().notNull(),
  },
  (t) => [
    unique('cash_flows_account_ref').on(t.accountId, t.ref),
    index('cash_flows_account_date').on(t.accountId, t.date),
    index('cash_flows_instrument').on(t.instrumentId),
    index('cash_flows_counterpart').on(t.counterpartId),
    check('cash_flows_kind', oneOf(t.kind, CASH_FLOW_KINDS)),
    check('cash_flows_source', oneOf(t.source, DATA_SOURCES)),
    check('cash_flows_amount', sql`${t.amountMinor} <> 0`),
  ],
);

/** Closing prices from a price service, for holdings whose provider gives none. */
export const prices = pgTable(
  'prices',
  {
    instrumentId: instrumentId(),
    date: day('date').notNull(),
    price: decimal('price').notNull(),
    currency: text('currency').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.instrumentId, t.date] }),
    check('prices_currency', currencyShape(t.currency)),
  ],
);

/** Where the price service finds an instrument. */
export const priceListings = pgTable(
  'price_listings',
  {
    instrumentId: uuid('instrument_id')
      .primaryKey()
      .references(() => instruments.id, { onDelete: 'cascade' }),
    /** Such as "EXWD.LSE". Null: looked for and not found. */
    code: text('code'),
    /** As quoted, so GBX for pence. Null with `code`. */
    currency: text('currency'),
    isin: text('isin'),
    /** The London day prices were last asked for. Null: not yet. */
    checkedOn: day('checked_on'),
  },
  (t) => [check('price_listings_whole', sql`(${t.code} is null) = (${t.currency} is null)`)],
);

/** How much of `currency` one pound bought on a day. */
export const fxRates = pgTable(
  'fx_rates',
  {
    currency: text('currency').notNull(),
    date: day('date').notNull(),
    perPound: decimal('per_pound').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.currency, t.date] }),
    check('fx_rates_currency', currencyShape(t.currency)),
    check('fx_rates_positive', sql`${t.perPound} > 0`),
  ],
);

/** Closing prices of the funds that stand for an index (BENCHMARKS in @finance/core). */
export const benchmarkPrices = pgTable(
  'benchmark_prices',
  {
    benchmark: text('benchmark').$type<BenchmarkId>().notNull(),
    date: day('date').notNull(),
    /** As quoted, so pounds for one fund and pence for another: only its change is used. */
    price: decimal('price').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.benchmark, t.date] }),
    check('benchmark_prices_benchmark', oneOf(t.benchmark, BENCHMARK_IDS)),
    check('benchmark_prices_positive', sql`${t.price} > 0`),
  ],
);

/** The index the person compares with: a single row, and none until they pick another. */
export const benchmarkChoice = pgTable(
  'benchmark_choice',
  {
    id: smallint('id').primaryKey().default(1),
    benchmark: text('benchmark').$type<BenchmarkId>().notNull(),
    /** The London day its prices were last asked for. Null: not yet. */
    checkedOn: day('checked_on'),
  },
  (t) => [
    check('benchmark_choice_single_row', sql`${t.id} = 1`),
    check('benchmark_choice_benchmark', oneOf(t.benchmark, BENCHMARK_IDS)),
  ],
);

/** What a fund holds, as its manager publishes it (src/funds). */
export const fundLists = pgTable(
  'fund_lists',
  {
    isin: text('isin').primaryKey(),
    /** The day the manager says it held this. Null with `lines`: no list was found so far. */
    asOf: day('as_of'),
    lines: jsonb('lines').$type<FundLine[]>(),
    /** The London day it was last asked for. */
    checkedOn: day('checked_on').notNull(),
    /** The last try did not get an answer, so it is tried again the next day. */
    failed: boolean('failed').notNull(),
  },
  (t) => [check('fund_lists_whole', sql`(${t.asOf} is null) = (${t.lines} is null)`)],
);

/** The fund whose list the person picked for a holding or an account that has none (STAND_INS). */
export const standIns = pgTable(
  'stand_ins',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    instrumentId: uuid('instrument_id')
      .unique()
      .references(() => instruments.id, { onDelete: 'cascade' }),
    accountId: uuid('account_id')
      .unique()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    standIn: text('stand_in').$type<StandInId>().notNull(),
  },
  (t) => [
    check('stand_ins_one_owner', sql`(${t.instrumentId} is null) <> (${t.accountId} is null)`),
    check('stand_ins_stand_in', oneOf(t.standIn, STAND_IN_IDS)),
  ],
);

/** What only the person knows about a tax year. No row: the standard limit, and no total given. */
export const taxYears = pgTable(
  'tax_years',
  {
    /** The calendar year it starts in: 2026 is 2026-27. */
    year: smallint('year').primaryKey(),
    pensionLimit: text('pension_limit').$type<PensionLimitKind>().notNull(),
    taperedLimitMinor: minor('tapered_limit_minor'),
    /** Everything paid into pensions, from statements. In place of the payments recorded. */
    pensionTotalMinor: minor('pension_total_minor'),
    /** Sets the savings allowance. Null: not given. */
    taxBand: text('tax_band').$type<TaxBand>(),
    /** Capital losses of earlier years to use in this one. Null: worked out from the sales. */
    earlierLossesMinor: minor('earlier_losses_minor'),
  },
  (t) => [
    check('tax_years_pension_limit', oneOf(t.pensionLimit, PENSION_LIMIT_KINDS)),
    check('tax_years_tax_band', oneOf(t.taxBand, TAX_BANDS)),
    check(
      'tax_years_tapered',
      sql`(${t.pensionLimit} = 'tapered') = (${t.taperedLimitMinor} is not null)`,
    ),
    check('tax_years_amounts', sql`${t.taperedLimitMinor} >= 0 and ${t.pensionTotalMinor} >= 0`),
    check('tax_years_earlier_losses', sql`${t.earlierLossesMinor} >= 0`),
  ],
);

/** What there is to pay into regular savers: a single row, and none until it is given. */
export const saverMoney = pgTable(
  'saver_money',
  {
    id: smallint('id').primaryKey().default(1),
    availableMinor: minor('available_minor').notNull(),
    monthlyMinor: minor('monthly_minor').notNull(),
    /** The yearly rate of the easy-access account, in percent. */
    easyRate: decimal('easy_rate').notNull(),
    /** It is a cash ISA. */
    easyTaxFree: boolean('easy_tax_free').notNull(),
    /** The tax on more interest. Null: none, as it stays within the savings allowance. */
    taxBand: text('tax_band').$type<TaxBand>(),
  },
  (t) => [
    check('saver_money_single_row', sql`${t.id} = 1`),
    check('saver_money_tax_band', oneOf(t.taxBand, TAX_BANDS)),
    check(
      'saver_money_amounts',
      sql`${t.availableMinor} >= 0 and ${t.monthlyMinor} >= 0 and ${t.easyRate} >= 0`,
    ),
  ],
);

/** What the person said for the forecast (core forecast.ts). A single row, in pounds. */
export const forecastPlan = pgTable(
  'forecast_plan',
  {
    id: smallint('id').primaryKey().default(1),
    bornOn: day('born_on').notNull(),
    stopAge: smallint('stop_age').notNull(),
    untilAge: smallint('until_age').notNull(),
    /** A year, in today's money, after tax. */
    spendingMinor: minor('spending_minor').notNull(),
    pensionMonthlyMinor: minor('pension_monthly_minor').notNull(),
    otherMonthlyMinor: minor('other_monthly_minor').notNull(),
    /** A year. */
    statePensionMinor: minor('state_pension_minor').notNull(),
    statePensionAge: smallint('state_pension_age').notNull(),
    /** When the person's own pensions open. */
    pensionAge: smallint('pension_age').notNull(),
    /** Yearly, above inflation, in percent, like the swing. */
    growth: decimal('growth').notNull(),
    swing: decimal('swing').notNull(),
    countSavings: boolean('count_savings').notNull(),
    countCrypto: boolean('count_crypto').notNull(),
    scottishTax: boolean('scottish_tax').notNull().default(false),
  },
  (t) => [
    check('forecast_plan_single_row', sql`${t.id} = 1`),
    check('forecast_plan_ages', sql`${t.stopAge} < ${t.untilAge}`),
    check(
      'forecast_plan_amounts',
      sql`${t.spendingMinor} >= 0 and ${t.pensionMonthlyMinor} >= 0 and ${t.otherMonthlyMinor} >= 0 and ${t.statePensionMinor} >= 0 and ${t.growth} >= 0 and ${t.swing} >= 0`,
    ),
  ],
);

/** What a platform or pension charges in a year, when the person typed it in (core fees.ts). */
export const accountFees = pgTable(
  'account_fees',
  {
    accountId: accountId().primaryKey(),
    /** In percent of the value. */
    rate: decimal('rate').notNull(),
    /** The most that the rate comes to; null when there is no limit. */
    mostMinor: minor('most_minor'),
    fixedMinor: minor('fixed_minor').notNull(),
  },
  (t) => [
    check(
      'account_fees_amounts',
      sql`${t.rate} >= 0 and ${t.mostMinor} >= 0 and ${t.fixedMinor} >= 0`,
    ),
  ],
);

/** What the person wants an account to be worth, and by when (core goals.ts). */
export const goals = pgTable(
  'goals',
  {
    accountId: accountId().primaryKey(),
    name: text('name').notNull(),
    targetMinor: minor('target_minor').notNull(),
    date: day('date').notNull(),
    /** Yearly, in percent. */
    growth: decimal('growth').notNull(),
  },
  (t) => [check('goals_amounts', sql`${t.targetMinor} > 0 and ${t.growth} >= 0`)],
);

/** The ongoing charge of a fund in a year, in percent. No row: not known. */
export const fundCharges = pgTable(
  'fund_charges',
  { instrumentId: instrumentId().primaryKey(), charge: decimal('charge').notNull() },
  (t) => [check('fund_charges_charge', sql`${t.charge} >= 0`)],
);

/** The split the person wants, in whole percent. A single row; none without a target. */
export const mixTarget = pgTable(
  'mix_target',
  {
    id: smallint('id').primaryKey().default(1),
    shares: smallint('shares').notNull(),
    bonds: smallint('bonds').notNull(),
    cash: smallint('cash').notNull(),
    crypto: smallint('crypto').notNull(),
  },
  (t) => [
    check('mix_target_single_row', sql`${t.id} = 1`),
    check(
      'mix_target_whole',
      sql`${t.shares} >= 0 and ${t.bonds} >= 0 and ${t.cash} >= 0 and ${t.crypto} >= 0 and ${t.shares} + ${t.bonds} + ${t.cash} + ${t.crypto} = 100`,
    ),
  ],
);

/** A regular saver that is open, or that the person could open. In pounds. */
export const regularSavers = pgTable(
  'regular_savers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    /** Yearly (AER), in percent. */
    rate: decimal('rate').notNull(),
    monthlyMaxMinor: minor('monthly_max_minor').notNull(),
    /** Due every month. 0: a month can be skipped. */
    monthlyMinMinor: minor('monthly_min_minor').notNull(),
    withdrawals: boolean('withdrawals').notNull(),
    termMonths: smallint('term_months').notNull(),
    /** Null, like the balance: not opened yet. */
    endsOn: day('ends_on'),
    balanceMinor: minor('balance_minor'),
    /** The last month whose payment is in the balance, such as "2026-12". */
    paidMonth: text('paid_month'),
    createdAt: instant('created_at').notNull().defaultNow(),
  },
  (t) => [
    check('regular_savers_opened', sql`(${t.endsOn} is null) = (${t.balanceMinor} is null)`),
    check('regular_savers_paid_month', sql`${t.paidMonth} is null or ${t.endsOn} is not null`),
    check(
      'regular_savers_amounts',
      sql`${t.rate} >= 0 and ${t.monthlyMinMinor} >= 0 and ${t.monthlyMaxMinor} >= ${t.monthlyMinMinor} and ${t.monthlyMaxMinor} > 0 and ${t.balanceMinor} >= 0 and ${t.termMonths} > 0`,
    ),
  ],
);

/**
 * What a bank account paid and got, as the bank says. Kept apart from `cash_flows`: spending is
 * neither an investment's payment nor its return.
 */
export const bankPayments = pgTable(
  'bank_payments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    accountId: accountId(),
    /** The bank's own id, so a second read adds nothing. */
    ref: text('ref').notNull(),
    date: day('date').notNull(),
    /** Above zero into the account, below zero out of it. */
    amountMinor: minor('amount_minor').notNull(),
    payee: text('payee').notNull(),
    detail: text('detail'),
    /** What the bank calls it. */
    bankCategory: text('bank_category').$type<SpendingCategory>(),
    /** What the person picked for this one payment. A read never changes it. */
    chosenCategory: text('chosen_category').$type<SpendingCategory>(),
  },
  (t) => [
    unique('bank_payments_account_ref').on(t.accountId, t.ref),
    index('bank_payments_date').on(t.date),
    check('bank_payments_amount', sql`${t.amountMinor} <> 0`),
    check('bank_payments_bank_category', oneOf(t.bankCategory, SPENDING_CATEGORIES)),
    check('bank_payments_chosen_category', oneOf(t.chosenCategory, SPENDING_CATEGORIES)),
  ],
);

/** The category of every payment that has this text in it. */
export const categoryRules = pgTable(
  'category_rules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    text: text('text').notNull(),
    category: text('category').$type<SpendingCategory>().notNull(),
  },
  (t) => [
    uniqueIndex('category_rules_text').on(sql`lower(${t.text})`),
    check('category_rules_category', oneOf(t.category, SPENDING_CATEGORIES)),
  ],
);

/** A bill, or money that comes in as regularly. */
export const bills = pgTable(
  'bills',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    accountId: accountId(),
    name: text('name').notNull(),
    /** Below zero for a bill, above zero for money that comes in. */
    amountMinor: minor('amount_minor').notNull(),
    every: text('every').$type<BillPeriod>().notNull(),
    /** A day it is due; the later ones are counted from it. */
    startsOn: day('starts_on').notNull(),
    /** How the bank names it. */
    text: text('text').notNull(),
  },
  (t) => [
    index('bills_account').on(t.accountId),
    check('bills_every', oneOf(t.every, BILL_PERIODS)),
    check('bills_amount', sql`${t.amountMinor} <> 0`),
  ],
);
