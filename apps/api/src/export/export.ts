import {
  accountTypeLabel,
  ALLOWANCE_CURRENCY,
  billPeriodLabel,
  HOME_CURRENCY,
  institutionName,
  sortPayments,
  spendingCategoryLabel,
  taxYearName,
} from '@finance/core';
import { asc, eq } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { strToU8, zipSync } from 'fflate';
import type { Database, Transaction } from '../db/client';
import {
  accountFees,
  accounts,
  bills,
  cashBalances,
  cashFlows,
  connections,
  dailyValues,
  forecastPlan,
  fundCharges,
  fxRates,
  goals,
  holdings,
  holdingValues,
  instruments,
  mixTarget,
  orders,
  prices,
  regularSavers,
  saverMoney,
  shareMoves,
  taxYears,
} from '../db/schema/index';
import { readBankPayments, readRules } from '../db/spending';
import { amount, csvFile, quantity } from './csv';

/*
 * Everything the person put in or that was read for them, as CSV files in one zip. What it leaves
 * out is only of use to this app: sessions, provider keys, and where prices are found
 * (test/export.test.ts lists the tables). docs/hosting.md says how it differs from a backup.
 */

/** The columns that say which account a row belongs to; two accounts can share a name. */
const ACCOUNT = { accountId: accounts.id, account: accounts.name, currency: accounts.currency };
const INSTRUMENT = { name: instruments.name, symbol: instruments.symbol, isin: instruments.isin };

async function accountsFile(tx: Transaction): Promise<string> {
  const rows = await tx
    .select({ account: accounts, connection: connections.label })
    .from(accounts)
    .leftJoin(connections, eq(connections.id, accounts.connectionId))
    .orderBy(asc(accounts.createdAt), asc(accounts.id));
  return csvFile(
    ['Account ID', 'Account', 'Provider', 'Type', 'Currency', 'Flexible ISA', 'Connection'],
    rows.map(({ account: a, connection }) => [
      a.id,
      a.name,
      institutionName(a.institution),
      accountTypeLabel(a.type),
      a.currency,
      a.flexible ? 'yes' : 'no',
      connection,
    ]),
  );
}

async function valuesFile(tx: Transaction): Promise<string> {
  const rows = await tx
    .select({ ...ACCOUNT, value: dailyValues })
    .from(dailyValues)
    .innerJoin(accounts, eq(accounts.id, dailyValues.accountId))
    .orderBy(asc(dailyValues.date), asc(accounts.name), asc(accounts.id));
  return csvFile(
    ['Date', 'Account ID', 'Account', 'Value', 'Of which cash', 'Currency', 'Source'],
    rows.map(({ accountId, account, currency, value: v }) => [
      v.date,
      accountId,
      account,
      amount(v.valueMinor, currency),
      amount(v.cashMinor, currency),
      currency,
      v.source,
    ]),
  );
}

const HOLDING_COLUMNS = [
  'Account ID',
  'Account',
  'Name',
  'Symbol',
  'ISIN',
  'Quantity',
  'Cost',
  'Value',
  'Currency',
];

type HoldingRow = Record<'accountId' | 'account' | 'name' | 'quantity' | 'currency', string> &
  Record<'symbol' | 'isin', string | null> &
  Record<'costMinor' | 'valueMinor', number | null>;

const holdingCells = (h: HoldingRow) => [
  h.accountId,
  h.account,
  h.name,
  h.symbol,
  h.isin,
  quantity(h.quantity),
  amount(h.costMinor, h.currency),
  amount(h.valueMinor, h.currency),
  h.currency,
];

async function holdingsFile(tx: Transaction): Promise<string> {
  const { quantity: held, costMinor, valueMinor } = holdings;
  const rows = await tx
    .select({ ...ACCOUNT, ...INSTRUMENT, quantity: held, costMinor, valueMinor })
    .from(holdings)
    .innerJoin(accounts, eq(accounts.id, holdings.accountId))
    .innerJoin(instruments, eq(instruments.id, holdings.instrumentId))
    .orderBy(asc(accounts.name), asc(accounts.id), asc(instruments.name), asc(instruments.id));
  return csvFile(HOLDING_COLUMNS, rows.map(holdingCells));
}

async function holdingHistoryFile(tx: Transaction): Promise<string> {
  const { date, quantity: held, costMinor, valueMinor } = holdingValues;
  const rows = await tx
    .select({ ...ACCOUNT, ...INSTRUMENT, date, quantity: held, costMinor, valueMinor })
    .from(holdingValues)
    .innerJoin(accounts, eq(accounts.id, holdingValues.accountId))
    .innerJoin(instruments, eq(instruments.id, holdingValues.instrumentId))
    .orderBy(asc(date), asc(accounts.name), asc(accounts.id), asc(instruments.name));
  return csvFile(
    ['Date', ...HOLDING_COLUMNS],
    rows.map((row) => [row.date, ...holdingCells(row)]),
  );
}

async function ordersFile(tx: Transaction): Promise<string> {
  const rows = await tx
    .select({ ...ACCOUNT, ...INSTRUMENT, order: orders })
    .from(orders)
    .innerJoin(accounts, eq(accounts.id, orders.accountId))
    .innerJoin(instruments, eq(instruments.id, orders.instrumentId))
    .orderBy(asc(orders.executedAt), asc(orders.id));
  return csvFile(
    [
      'Time (UTC)',
      'Account ID',
      'Account',
      'Side',
      'Name',
      'Symbol',
      'ISIN',
      'Quantity',
      'Price',
      'Price currency',
      'Total',
      'Of which fees',
      'Currency',
      'Reference',
      'Source',
    ],
    rows.map(({ order: o, ...r }) => [
      o.executedAt.toISOString(),
      r.accountId,
      r.account,
      o.side,
      r.name,
      r.symbol,
      r.isin,
      quantity(o.quantity),
      quantity(o.unitPrice),
      o.priceCurrency,
      amount(o.totalMinor, r.currency),
      amount(o.feesMinor, r.currency),
      r.currency,
      o.ref,
      o.source,
    ]),
  );
}

async function shareMovesFile(tx: Transaction): Promise<string> {
  const rows = await tx
    .select({ ...ACCOUNT, ...INSTRUMENT, move: shareMoves })
    .from(shareMoves)
    .innerJoin(accounts, eq(accounts.id, shareMoves.accountId))
    .innerJoin(instruments, eq(instruments.id, shareMoves.instrumentId))
    .orderBy(asc(shareMoves.date), asc(shareMoves.ref));
  return csvFile(
    [
      'Date',
      'Account ID',
      'Account',
      'Kind',
      'Name',
      'Symbol',
      'ISIN',
      'Quantity',
      'Reference',
      'Source',
    ],
    rows.map(({ move, ...r }) => [
      move.date,
      r.accountId,
      r.account,
      move.kind,
      r.name,
      r.symbol,
      r.isin,
      quantity(move.quantity),
      move.ref,
      move.source,
    ]),
  );
}

async function paymentsFile(tx: Transaction): Promise<string> {
  const other = alias(cashFlows, 'other');
  const otherAccount = alias(accounts, 'other_account');
  const rows = await tx
    .select({
      ...ACCOUNT,
      flow: cashFlows,
      paidBy: instruments.name,
      otherId: otherAccount.id,
      other: otherAccount.name,
    })
    .from(cashFlows)
    .innerJoin(accounts, eq(accounts.id, cashFlows.accountId))
    .leftJoin(instruments, eq(instruments.id, cashFlows.instrumentId))
    .leftJoin(other, eq(other.id, cashFlows.counterpartId))
    .leftJoin(otherAccount, eq(otherAccount.id, other.accountId))
    .orderBy(asc(cashFlows.date), asc(cashFlows.id));
  return csvFile(
    [
      'Date',
      'Account ID',
      'Account',
      'Kind',
      'Amount',
      'Currency',
      'Paid by',
      'Other account ID',
      'Other account',
      'Note',
      'Reference',
      'Source',
    ],
    rows.map(({ flow: f, ...r }) => [
      f.date,
      r.accountId,
      r.account,
      f.kind.replaceAll('_', ' '),
      amount(f.amountMinor, r.currency),
      r.currency,
      r.paidBy,
      r.otherId,
      r.other,
      f.note,
      f.ref,
      f.source,
    ]),
  );
}

async function cashFile(tx: Transaction): Promise<string> {
  const rows = await tx
    .select({ ...ACCOUNT, date: cashBalances.date, minor: cashBalances.amountMinor })
    .from(cashBalances)
    .innerJoin(accounts, eq(accounts.id, cashBalances.accountId))
    .orderBy(asc(cashBalances.date), asc(accounts.name), asc(accounts.id));
  return csvFile(
    ['Date', 'Account ID', 'Account', 'Cash', 'Currency'],
    rows.map((r) => [r.date, r.accountId, r.account, amount(r.minor, r.currency), r.currency]),
  );
}

async function pricesFile(tx: Transaction): Promise<string> {
  const rows = await tx
    .select({ ...INSTRUMENT, date: prices.date, price: prices.price, currency: prices.currency })
    .from(prices)
    .innerJoin(instruments, eq(instruments.id, prices.instrumentId))
    .orderBy(asc(prices.date), asc(instruments.name), asc(instruments.id));
  return csvFile(
    ['Date', 'Name', 'Symbol', 'ISIN', 'Price', 'Currency'],
    rows.map((r) => [r.date, r.name, r.symbol, r.isin, quantity(r.price), r.currency]),
  );
}

async function ratesFile(tx: Transaction): Promise<string> {
  const rows = await tx.select().from(fxRates).orderBy(asc(fxRates.date), asc(fxRates.currency));
  return csvFile(
    ['Date', 'Currency', `For one ${HOME_CURRENCY}`],
    rows.map((r) => [r.date, r.currency, quantity(r.perPound)]),
  );
}

async function taxYearsFile(tx: Transaction): Promise<string> {
  const rows = await tx.select().from(taxYears).orderBy(asc(taxYears.year));
  return csvFile(
    [
      'Tax year',
      'Pension limit',
      'Tapered limit',
      'Pension total',
      'Tax band',
      'Earlier losses',
      'Currency',
    ],
    rows.map((r) => [
      taxYearName(r.year),
      r.pensionLimit,
      amount(r.taperedLimitMinor, ALLOWANCE_CURRENCY),
      amount(r.pensionTotalMinor, ALLOWANCE_CURRENCY),
      r.taxBand,
      amount(r.earlierLossesMinor, ALLOWANCE_CURRENCY),
      ALLOWANCE_CURRENCY,
    ]),
  );
}

async function saversFile(tx: Transaction): Promise<string> {
  const rows = await tx
    .select()
    .from(regularSavers)
    .orderBy(asc(regularSavers.createdAt), asc(regularSavers.id));
  return csvFile(
    [
      'Regular saver',
      'Rate %',
      'Most a month',
      'Least a month',
      'Withdrawals',
      'Months',
      'Ends',
      'Balance',
      'Last month paid',
      'Currency',
    ],
    rows.map((r) => [
      r.name,
      quantity(r.rate),
      amount(r.monthlyMaxMinor, HOME_CURRENCY),
      amount(r.monthlyMinMinor, HOME_CURRENCY),
      r.withdrawals ? 'yes' : 'no',
      String(r.termMonths),
      r.endsOn,
      amount(r.balanceMinor, HOME_CURRENCY),
      r.paidMonth,
      HOME_CURRENCY,
    ]),
  );
}

async function forecastFile(tx: Transaction): Promise<string> {
  const rows = await tx.select().from(forecastPlan);
  return csvFile(
    [
      'Born on',
      'Stop work at',
      'Last until',
      'Spending a year after tax',
      'Into pensions a month',
      'Into other accounts a month',
      'State Pension a year',
      'State Pension from',
      'Pensions open at',
      'Growth %',
      'Swing %',
      'Savings counted',
      'Crypto counted',
      'Scottish tax',
      'Currency',
    ],
    rows.map((r) => [
      r.bornOn,
      String(r.stopAge),
      String(r.untilAge),
      amount(r.spendingMinor, HOME_CURRENCY),
      amount(r.pensionMonthlyMinor, HOME_CURRENCY),
      amount(r.otherMonthlyMinor, HOME_CURRENCY),
      amount(r.statePensionMinor, HOME_CURRENCY),
      String(r.statePensionAge),
      String(r.pensionAge),
      quantity(r.growth),
      quantity(r.swing),
      r.countSavings ? 'yes' : 'no',
      r.countCrypto ? 'yes' : 'no',
      r.scottishTax ? 'yes' : 'no',
      HOME_CURRENCY,
    ]),
  );
}

async function mixFile(tx: Transaction): Promise<string> {
  const rows = await tx.select().from(mixTarget);
  return csvFile(
    ['Shares %', 'Bonds %', 'Cash %', 'Crypto %'],
    rows.map((r) => [r.shares, r.bonds, r.cash, r.crypto].map(String)),
  );
}

async function feesFile(tx: Transaction): Promise<string> {
  const rows = await tx
    .select({ ...ACCOUNT, fee: accountFees })
    .from(accountFees)
    .innerJoin(accounts, eq(accounts.id, accountFees.accountId))
    .orderBy(asc(accounts.name), asc(accounts.id));
  return csvFile(
    ['Account ID', 'Account', 'Fee % a year', 'At most a year', 'Fixed a year', 'Currency'],
    rows.map(({ fee, ...r }) => [
      r.accountId,
      r.account,
      quantity(fee.rate),
      amount(fee.mostMinor, r.currency),
      amount(fee.fixedMinor, r.currency),
      r.currency,
    ]),
  );
}

async function goalsFile(tx: Transaction): Promise<string> {
  const rows = await tx
    .select({ ...ACCOUNT, goal: goals })
    .from(goals)
    .innerJoin(accounts, eq(accounts.id, goals.accountId))
    .orderBy(asc(goals.date), asc(accounts.id));
  return csvFile(
    ['Goal', 'Account ID', 'Account', 'Target', 'Currency', 'By', 'Growth % a year'],
    rows.map(({ goal, ...r }) => [
      goal.name,
      r.accountId,
      r.account,
      amount(goal.targetMinor, r.currency),
      r.currency,
      goal.date,
      quantity(goal.growth),
    ]),
  );
}

async function fundChargesFile(tx: Transaction): Promise<string> {
  const rows = await tx
    .select({ ...INSTRUMENT, charge: fundCharges.charge })
    .from(fundCharges)
    .innerJoin(instruments, eq(instruments.id, fundCharges.instrumentId))
    .orderBy(asc(instruments.name), asc(instruments.id));
  return csvFile(
    ['Name', 'Symbol', 'ISIN', 'Ongoing charge % a year'],
    rows.map((r) => [r.name, r.symbol, r.isin, quantity(r.charge)]),
  );
}

async function saverMoneyFile(tx: Transaction): Promise<string> {
  const rows = await tx.select().from(saverMoney);
  return csvFile(
    ['To pay in now', 'Added each month', 'Easy-access rate %', 'Cash ISA', 'Tax band', 'Currency'],
    rows.map((r) => [
      amount(r.availableMinor, HOME_CURRENCY),
      amount(r.monthlyMinor, HOME_CURRENCY),
      quantity(r.easyRate),
      r.easyTaxFree ? 'yes' : 'no',
      r.taxBand,
      HOME_CURRENCY,
    ]),
  );
}

async function spendingFile(tx: Transaction): Promise<string> {
  const sorted = sortPayments(await readBankPayments(tx), await readRules(tx));
  return csvFile(
    ['Date', 'Account ID', 'Account', 'Payee', 'Detail', 'Category', 'Amount', 'Currency'],
    sorted.map((p) => [
      p.date,
      p.accountId,
      p.accountName,
      p.payee,
      p.detail,
      spendingCategoryLabel(p.category),
      amount(p.amount, p.currency),
      p.currency,
    ]),
  );
}

async function rulesFile(tx: Transaction): Promise<string> {
  const rules = await readRules(tx);
  return csvFile(
    ['Payments with', 'Category'],
    rules.map((r) => [r.text, spendingCategoryLabel(r.category)]),
  );
}

async function billsFile(tx: Transaction): Promise<string> {
  const rows = await tx
    .select({ ...ACCOUNT, bill: bills })
    .from(bills)
    .innerJoin(accounts, eq(accounts.id, bills.accountId))
    .orderBy(asc(bills.name), asc(bills.id));
  return csvFile(
    ['Bill', 'Account ID', 'Account', 'Amount', 'Currency', 'Due', 'From', 'Name at the bank'],
    rows.map(({ bill: b, ...r }) => [
      b.name,
      r.accountId,
      r.account,
      amount(b.amountMinor, r.currency),
      r.currency,
      billPeriodLabel(b.every),
      b.startsOn,
      b.text,
    ]),
  );
}

const FILES: Readonly<Record<string, (tx: Transaction) => Promise<string>>> = {
  'accounts.csv': accountsFile,
  'values.csv': valuesFile,
  'holdings.csv': holdingsFile,
  'holding-history.csv': holdingHistoryFile,
  'orders.csv': ordersFile,
  'share-moves.csv': shareMovesFile,
  'payments.csv': paymentsFile,
  'cash.csv': cashFile,
  'prices.csv': pricesFile,
  'exchange-rates.csv': ratesFile,
  'tax-years.csv': taxYearsFile,
  'regular-savers.csv': saversFile,
  'regular-saver-money.csv': saverMoneyFile,
  'spending.csv': spendingFile,
  'spending-rules.csv': rulesFile,
  'bills.csv': billsFile,
  'forecast.csv': forecastFile,
  'target-mix.csv': mixFile,
  'fees.csv': feesFile,
  'fund-charges.csv': fundChargesFile,
  'goals.csv': goalsFile,
};

/** A zip of CSV files, all read at one moment, so an update halfway through cannot split them. */
export async function exportZip(db: Database): Promise<Uint8Array<ArrayBuffer>> {
  const files = await db.transaction(
    async (tx) => {
      const read: Record<string, Uint8Array> = {};
      for (const [name, file] of Object.entries(FILES)) read[name] = strToU8(await file(tx));
      return read;
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
  return new Uint8Array(zipSync(files));
}
