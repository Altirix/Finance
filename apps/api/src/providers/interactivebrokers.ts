import {
  addDays,
  addDecimals,
  divideDecimals,
  londonDay,
  londonInstant,
  multiplyDecimals,
  type CashFlowKind,
  type InstrumentKind,
} from '@finance/core';
import { XMLParser } from 'fast-xml-parser';
import { z } from 'zod';
import { mergeHoldings } from './holdings';
import { readAnswer, send } from './http';
import { absolute, Decimal, isNegative, isZero, minorOf } from './numbers';
import {
  ConnectorError,
  type AccountData,
  type Connector,
  type HistoryContext,
  type HistoryPart,
  type ProviderAccount,
  type ProviderCashFlow,
  type ProviderInstrument,
  type ProviderOrder,
  type ReadContext,
} from './types';

/*
 * Interactive Brokers' Flex Web Service. The person makes a report (an Activity Flex Query) there
 * and a token that can only fetch reports. A fetch has two steps: ask for the report, then collect
 * it when it is ready. The report is XML, and is about the days up to the last working day.
 * https://www.interactivebrokers.com/docs/web-api/api-reference/send-request
 */

const ORIGIN = 'https://ndcdyn.interactivebrokers.com';
const API = '/AccountManagement/FlexWebService';
const ID = 'interactivebrokers';
const NAME = 'Interactive Brokers';

/** One request a second and ten a minute are allowed. */
const FIRST_LOOK_MS = 2000;
const NEXT_LOOK_MS = 7000;
const LOOKS = 9;
/** A report has at most 365 days. */
const WINDOW_DAYS = 364;

const list = new Set([
  'FlexStatement',
  'EquitySummaryByReportDateInBase',
  'OpenPosition',
  'Trade',
  'CashTransaction',
]);
const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  parseAttributeValue: false,
  parseTagValue: false,
  isArray: (name) => list.has(name),
});

function parseXml(text: string): unknown {
  try {
    return xml.parse(text);
  } catch {
    throw new ConnectorError('unexpected', `${NAME} answered something that is not XML`);
  }
}

/** What an error code means. The rest say that the report is not ready yet. */
const REFUSED = new Set(['1012', '1015']);
const LACKS_ACCESS = new Set(['1010', '1011', '1013', '1014', '1016']);
const UNEXPECTED = new Set(['1017', '1020']);
/** There is no report for these days. */
const NO_REPORT = '1003';

const Response = z.object({
  FlexStatementResponse: z.object({
    ReferenceCode: z.string().nullish(),
    ErrorCode: z.string().nullish(),
  }),
});

function throwFor(code: string): void {
  if (REFUSED.has(code)) throw new ConnectorError('key_refused', `${NAME} refused the token`);
  if (LACKS_ACCESS.has(code)) {
    throw new ConnectorError('key_lacks_access', `${NAME} cannot make the report (${code})`);
  }
  if (UNEXPECTED.has(code)) throw new ConnectorError('unexpected', `${NAME} answered ${code}`);
}

async function call(context: ReadContext, step: string, query: Record<string, string>) {
  const { token = '' } = context.credentials;
  const search = new URLSearchParams({ t: token, v: '3', ...query });
  const { status, text } = await send(context, NAME, `${ORIGIN}${API}/${step}?${search}`, {
    headers: { 'user-agent': 'finance/1.0' },
  });
  if (status !== 200) throw new ConnectorError('unexpected', `${NAME} answered ${status}`);
  return parseXml(text);
}

interface Days {
  from: string;
  to: string;
}
const compact = (day: string) => day.replaceAll('-', '');

/** The report of the query's own period, or of other days. Null when there is none for them. */
async function fetchReport(context: ReadContext, days?: Days): Promise<Statement[] | null> {
  const { queryId = '' } = context.credentials;
  const dates: Record<string, string> =
    days === undefined ? {} : { fd: compact(days.from), td: compact(days.to) };
  const asked = await call(context, 'SendRequest', { q: queryId, ...dates });
  const { ReferenceCode: reference, ErrorCode: refusal } = readAnswer(
    Response,
    asked,
    'report request',
  ).FlexStatementResponse;
  if (refusal === NO_REPORT) return null;
  if (refusal) throwFor(refusal);
  if (!reference) throw new ConnectorError('busy', `${NAME} asks to wait`);

  for (let look = 0; look < LOOKS; look += 1) {
    await context.wait(look === 0 ? FIRST_LOOK_MS : NEXT_LOOK_MS);
    // Not at the address the answer gives: the token goes to this one host only.
    const answer = await call(context, 'GetStatement', { q: reference });
    if (typeof answer === 'object' && answer !== null && 'FlexQueryResponse' in answer) {
      return readAnswer(Report, answer, 'report').FlexQueryResponse.FlexStatements.FlexStatement;
    }
    const code = readAnswer(Response, answer, 'report').FlexStatementResponse.ErrorCode ?? '';
    if (code === NO_REPORT) return null;
    throwFor(code);
  }
  throw new ConnectorError('busy', `${NAME} is still making the report`);
}

/** An attribute that is left out or empty is not there. */
const Text = z
  .string()
  .nullish()
  .transform((text) => text || undefined);
const Amount = z.preprocess((text) => text || undefined, Decimal.optional());

/** "2026-12-21;153000", "20261221;153000" or only the day. The clock is New York's. */
const When = z.string().transform((text, ctx) => {
  const match = /^(\d{4})-?(\d{2})-?(\d{2})(?:[;, T]+(\d{2}):?(\d{2}):?(\d{2}))?/.exec(text);
  if (match === null) {
    ctx.addIssue({ code: 'custom', message: 'Not a date' });
    return z.NEVER;
  }
  const [, year, month, date, hour, minute, second] = match;
  return {
    day: `${year}-${month}-${date}`,
    time: hour === undefined ? null : `${hour}:${minute}:${second}`,
  };
});
const MaybeWhen = z.preprocess((text) => text || undefined, When.optional());

const NEW_YORK = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York',
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

function instantOf({ day, time }: z.infer<typeof When>): Date {
  if (time === null) return londonInstant(day, '12:00:00');
  const inSummer = new Date(`${day}T${time}-04:00`);
  const shown = NEW_YORK.format(inSummer).replace(', ', 'T');
  return shown === `${day}T${time.slice(0, 5)}` ? inSummer : new Date(`${day}T${time}-05:00`);
}

const Asset = {
  assetCategory: Text,
  subCategory: Text,
  symbol: Text,
  description: Text,
  conid: Text,
  isin: Text,
  currency: z.string(),
  fxRateToBase: Decimal,
  levelOfDetail: Text,
};
const Position = z.object({
  ...Asset,
  position: Decimal,
  positionValue: Amount,
  costBasisMoney: Amount,
});
const Trade = z.object({
  ...Asset,
  transactionID: z.string().min(1),
  dateTime: MaybeWhen,
  tradeDate: MaybeWhen,
  quantity: Decimal,
  tradePrice: Decimal,
  proceeds: Decimal,
  netCash: Decimal,
  ibCommission: Amount,
  ibCommissionCurrency: Text,
  taxes: Amount,
});
const Payment = z.object({
  ...Asset,
  type: z.string(),
  // The summary rows, which are left out, have none.
  transactionID: Text,
  dateTime: MaybeWhen,
  reportDate: MaybeWhen,
  amount: Decimal,
});
const DayTotal = z.object({ reportDate: When, total: Decimal, cash: Amount });

/** The element around a list. Without rows it is an empty text; a section left out is undefined. */
const section = <K extends string, T extends z.ZodType>(name: K, row: T) =>
  z.preprocess(
    (value) =>
      value === undefined || value === null
        ? undefined
        : ((value as Partial<Record<string, unknown>>)[name] ?? []),
    z.array(row).optional(),
  );

const Statement = z.object({
  accountId: z.string().min(1),
  toDate: When,
  AccountInformation: z
    .object({ currency: Text, dateOpened: MaybeWhen, acctAlias: Text })
    .optional(),
  EquitySummaryInBase: section('EquitySummaryByReportDateInBase', DayTotal),
  OpenPositions: section('OpenPosition', Position),
  Trades: section('Trade', Trade),
  CashTransactions: section('CashTransaction', Payment),
});
type Statement = z.infer<typeof Statement>;
const Report = z.object({
  FlexQueryResponse: z.object({
    FlexStatements: z.object({ FlexStatement: z.array(Statement) }),
  }),
});

const KINDS = new Map<string, InstrumentKind>([
  ['STK', 'share'],
  ['FUND', 'fund'],
  ['BOND', 'bond'],
  ['BILL', 'bond'],
  ['CRYPTO', 'crypto'],
  ['CMDTY', 'other'],
]);

/** Null for options, futures, contracts for difference and money: the app does not keep them. */
function toInstrument(row: {
  assetCategory?: string | undefined;
  subCategory?: string | undefined;
  symbol?: string | undefined;
  description?: string | undefined;
  conid?: string | undefined;
  isin?: string | undefined;
}): ProviderInstrument | null {
  const kind = KINDS.get(row.assetCategory ?? '');
  const localId = row.conid ?? row.symbol;
  if (kind === undefined || localId === undefined) return null;
  // A coin can be listed with what it is priced in, such as BTC.USD.
  const symbol = kind === 'crypto' ? (row.symbol?.split('.')[0] ?? null) : (row.symbol ?? null);
  return {
    kind: kind === 'share' && row.subCategory === 'ETF' ? 'etf' : kind,
    name: row.description ?? symbol ?? 'Unnamed holding',
    symbol,
    isin: row.isin ?? null,
    localId,
  };
}

interface Base {
  currency: string;
}
const inBase = (amount: string, row: { fxRateToBase: string }, base: Base) =>
  minorOf(multiplyDecimals(amount, row.fxRateToBase), base.currency);

/** Each trade can also be listed in totals and lots, which would count it again. */
const isDetail = (level: string | undefined, detail: string) =>
  level === undefined || level === detail;

function toOrder(trade: z.infer<typeof Trade>, base: Base): ProviderOrder[] {
  const when = trade.dateTime ?? trade.tradeDate;
  const instrument = toInstrument(trade);
  if (!isDetail(trade.levelOfDetail, 'EXECUTION') || isZero(trade.quantity)) return [];
  if (instrument === null || when === undefined) return [];
  const quantity = absolute(trade.quantity);
  const costs = addDecimals([trade.ibCommission ?? '0', trade.taxes ?? '0']);
  const sameCurrency = (trade.ibCommissionCurrency ?? trade.currency) === trade.currency;
  return [
    {
      ref: `trade:${trade.transactionID}`,
      instrument,
      // By its sign: a purchase that was cancelled is listed again with the other sign.
      side: isNegative(trade.quantity) ? 'sell' : 'buy',
      executedAt: instantOf(when),
      quantity,
      // A bond's price is a percentage of what it pays back.
      unitPrice:
        instrument.kind === 'bond'
          ? divideDecimals(absolute(trade.proceeds), quantity)
          : absolute(trade.tradePrice),
      priceCurrency: trade.currency,
      total: Math.abs(inBase(trade.netCash, trade, base)),
      // What is paid is below zero.
      fees: sameCurrency ? Math.max(0, -inBase(costs, trade, base)) : null,
    },
  ];
}

function flowKind(type: string, amount: string): CashFlowKind | null {
  switch (type) {
    case 'Deposits & Withdrawals':
    case 'Deposits/Withdrawals':
      return isNegative(amount) ? 'withdrawal' : 'contribution';
    case 'Dividends':
    case 'Payment In Lieu Of Dividends':
      return 'dividend';
    case 'Withholding Tax':
      return 'tax';
    case 'Broker Interest Paid':
    case 'Broker Interest Received':
    case 'Bond Interest Paid':
    case 'Bond Interest Received':
      return 'interest';
    case 'Other Fees':
    case 'Advisor Fees':
    case 'Commission Adjustments':
      return 'fee';
    default:
      return null;
  }
}

function toFlow(row: z.infer<typeof Payment>, base: Base): ProviderCashFlow[] {
  const kind = flowKind(row.type, row.amount);
  const when = row.dateTime ?? row.reportDate;
  const amount = inBase(row.amount, row, base);
  if (!isDetail(row.levelOfDetail, 'DETAIL') || row.transactionID === undefined) return [];
  if (kind === null || when === undefined || amount === 0) return [];
  const ref = `cash:${row.transactionID}`;
  return [{ ref, kind, date: when.day, amount, instrument: toInstrument(row), note: null }];
}

function toHoldings(statement: Statement, base: Base): AccountData['holdings'] {
  const rows = statement.OpenPositions;
  if (rows === undefined) return undefined;
  // One total for each holding; its lots can be listed as well.
  const totals = rows.filter((p) => isDetail(p.levelOfDetail, 'SUMMARY'));
  const items = (totals.length > 0 ? totals : rows).flatMap((p) => {
    const instrument = toInstrument(p);
    if (instrument === null || isZero(p.position) || isNegative(p.position)) return [];
    const { positionValue: value, costBasisMoney: cost } = p;
    return [
      {
        instrument,
        quantity: p.position,
        // What another currency cost depends on the day it was bought: the orders tell.
        cost: cost === undefined || p.currency !== base.currency ? null : inBase(cost, p, base),
        value: value === undefined ? null : inBase(value, p, base),
      },
    ];
  });
  return { date: statement.toDate.day, items: mergeHoldings(ID, items) };
}

function toData(statement: Statement, currency: string): AccountData {
  const base = { currency };
  return {
    currency,
    values: (statement.EquitySummaryInBase ?? []).map(({ reportDate, total, cash }) => ({
      date: reportDate.day,
      total: minorOf(total, currency),
      cash: cash === undefined ? null : minorOf(cash, currency),
    })),
    orders: (statement.Trades ?? []).flatMap((t) => toOrder(t, base)),
    cashFlows: (statement.CashTransactions ?? []).flatMap((c) => toFlow(c, base)),
  };
}

async function readNow(context: ReadContext): Promise<ProviderAccount[]> {
  const report = (await fetchReport(context)) ?? [];
  // A query broken out by day has a statement for each day: the last one is now.
  const newest = new Map(
    [...report]
      .sort((a, b) => a.toDate.day.localeCompare(b.toDate.day))
      .map((s) => [s.accountId, s]),
  );
  return [...newest.values()].map((statement) => {
    const { accountId, AccountInformation: about } = statement;
    const currency = about?.currency;
    if (
      currency === undefined ||
      statement.EquitySummaryInBase === undefined ||
      statement.OpenPositions === undefined
    ) {
      throw new ConnectorError('key_lacks_access', `The ${NAME} query lacks a section`);
    }
    const holdings = toHoldings(statement, { currency });
    return {
      externalId: accountId,
      name: `${NAME} ${about?.acctAlias ?? accountId}`,
      institution: ID,
      data: { ...toData(statement, currency), ...(holdings === undefined ? {} : { holdings }) },
    };
  });
}

/** `next` is the last day of the part to read next, null when all is read; `read` has its accounts. */
const Cursor = z.object({ next: z.string().nullable(), read: z.array(z.string()) });

/**
 * Everything before what `readNow` gives, a year in each part and the newest first. After the first
 * time there is nothing left to do, unless an account was added.
 */
async function readHistory(context: HistoryContext): Promise<HistoryPart> {
  const ids = context.accounts.map((a) => a.externalId);
  const stored = Cursor.safeParse(context.cursor);
  const known = stored.success && ids.every((id) => stored.data.read.includes(id));
  const to = known ? stored.data.next : addDays(londonDay(context.now), -1);
  const cursor = (next: string | null) => ({ next, read: ids });
  if (to === null || ids.length === 0) return { accounts: [], cursor: cursor(null), more: false };

  const from = addDays(to, -WINDOW_DAYS);
  const statements = (await fetchReport(context, { from, to })) ?? [];
  const accounts = statements.flatMap((statement) => {
    const account = context.accounts.find((a) => a.externalId === statement.accountId);
    return account === undefined
      ? []
      : [{ externalId: account.externalId, data: toData(statement, account.currency) }];
  });
  const opened = statements.flatMap((s) => s.AccountInformation?.dateOpened?.day ?? []).sort()[0];
  const empty = accounts.every(
    ({ data }) =>
      data.orders?.length === 0 &&
      data.cashFlows?.length === 0 &&
      data.values?.every((v) => v.total === 0),
  );
  const more = !empty && (opened === undefined || opened < from);
  return { accounts, cursor: cursor(more ? addDays(from, -1) : null), more };
}

export const interactiveBrokers: Connector = {
  id: ID,
  name: NAME,
  usualType: 'general',
  manyAccounts: true,
  untested: true,
  credentials: [
    { key: 'queryId', label: 'Query ID', secret: false },
    { key: 'token', label: 'Flex token', secret: true },
  ],
  steps: [
    'In the Interactive Brokers Client Portal, open Performance & Reports, Flex Queries, and make a new Activity Flex Query.',
    'Add these sections with all their fields: Account Information, Net Asset Value (NAV) in Base, Open Positions (Summary), Trades (Executions) and Cash Transactions (Detail).',
    'Choose the format XML, the period Last 365 Calendar Days, and No for "Breakout by day". Keep the date format yyyyMMdd and the time format HHmmss. Save it, and copy the Query ID.',
    'On the same page, open Flex Web Service, turn it on and make a token. It can only fetch reports. It runs out after the time you choose, a year at most: make a new one then.',
    'The reports go up to the last working day, and leave out investments that you moved in from another broker.',
  ],
  readNow,
  readHistory,
};
