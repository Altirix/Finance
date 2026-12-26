import { londonDay } from '@finance/core';
import { z } from 'zod';
import { madeRefs, namesOf } from './bank';
import { categoryOfShop, categoryOfWord } from './bank-categories';
import { readCsv, type CsvRow } from './csv';
import { readAnswer, sendForText } from './http';
import { absolute, Decimal, minorOf, negated } from './numbers';
import {
  ConnectorError,
  FileProblem,
  type HistoryContext,
  type ProviderBankPayment,
} from './types';

/*
 * What the Trading 212 card paid. The card belongs to the Invest account. The list of transactions
 * names no shop, but the CSV report does: Finance asks for one, waits until it is made, and reads
 * the card's rows. Trading 212 shows a notification for each report, so one is asked for only when
 * money has left the account, or the card was used before, and at most twice a day.
 */

const NAME = 'Trading 212';
const PATH = '/api/v0/equity/history/exports';

/** One report may be asked for every 30 seconds, and the list of them once a minute. */
const ASK_PAUSE_MS = 31_000;
const LIST_PAUSE_MS = 61_000;
const MAX_LOOKS = 20;

const DAY_MS = 86_400_000;
/** Before the first cards were given out. */
const FIRST_CARD = Date.parse('2024-01-01T00:00:00Z');
const REPORT_MS = 365 * DAY_MS;
/** A card payment can settle, or be paid back, days later. */
const OVERLAP_MS = 30 * DAY_MS;
const BETWEEN_READS_MS = 12 * 3_600_000;
/** A read that failed is given up after this, so that it does not hold up the other lists. */
const GIVE_UP_MS = 3 * 3_600_000;

export const CardState = z.object({
  /** How far the reports go, or null before the first. */
  readTo: z.number().nullable(),
  /** The reports had a card payment. */
  used: z.boolean(),
  /** Money left the account since the last read, which may have been the card. */
  moneyOut: z.boolean(),
  /** When the last read started. It is also the end of what it reads. */
  startedAt: z.number().nullable(),
  /** The last read is not done. */
  going: z.boolean(),
  report: z.object({ id: z.number(), to: z.number(), looks: z.number() }).nullable(),
});
export type CardState = z.infer<typeof CardState>;

export const NO_CARD: CardState = {
  readTo: null,
  used: false,
  moneyOut: false,
  startedAt: null,
  going: false,
  report: null,
};

export const cardIsGoing = ({ going, startedAt }: CardState, now: Date): boolean =>
  going && now.getTime() - (startedAt ?? 0) < GIVE_UP_MS;

/** The state with a new read started, or null when there is no reason for one. */
export function startCard(card: CardState, now: Date): CardState | null {
  const wanted = card.used || card.moneyOut;
  if (!wanted || now.getTime() - (card.startedAt ?? 0) < BETWEEN_READS_MS) return null;
  return { ...card, startedAt: now.getTime(), going: true, report: null };
}

const Asked = z.object({ reportId: z.number() });
const Reports = z.array(
  z.object({ reportId: z.number(), status: z.string(), downloadLink: z.string().nullish() }),
);

const isoTime = (ms: number) => new Date(ms).toISOString().replace(/\.\d+/, '');

type Ask = (path: string, body?: object) => Promise<unknown>;

/** The next step: asks for a report, looks whether it is made, or reads it. */
export async function readCard(
  context: HistoryContext,
  card: CardState,
  currency: string,
  ask: Ask,
): Promise<{ payments: ProviderBankPayment[]; card: CardState }> {
  const end = card.startedAt ?? context.now.getTime();
  if (card.report === null) {
    const from = card.readTo === null ? FIRST_CARD : card.readTo - OVERLAP_MS;
    const to = Math.min(from + REPORT_MS, end);
    await context.wait(ASK_PAUSE_MS);
    const answer = await ask(PATH, {
      dataIncluded: {
        includeDividends: false,
        includeInterest: false,
        includeOrders: false,
        includeTransactions: true,
      },
      timeFrom: isoTime(from),
      timeTo: isoTime(to),
    });
    const { reportId } = readAnswer(Asked, answer, 'report');
    return { payments: [], card: { ...card, report: { id: reportId, to, looks: 0 } } };
  }

  const { id, to, looks } = card.report;
  await context.wait(LIST_PAUSE_MS);
  const reports = readAnswer(Reports, await ask(PATH), 'reports');
  const made = reports.find((r) => r.reportId === id);
  if (made?.status === 'Failed' || made?.status === 'Canceled' || looks >= MAX_LOOKS) {
    throw new ConnectorError('unexpected', `${NAME} did not make the report`);
  }
  if (made?.status !== 'Finished' || made.downloadLink == null) {
    return { payments: [], card: { ...card, report: { id, to, looks: looks + 1 } } };
  }
  const payments = cardPayments(await download(context, made.downloadLink), currency);
  return {
    payments,
    card: {
      ...card,
      readTo: to,
      used: card.used || payments.length > 0,
      moneyOut: card.moneyOut && to < end,
      going: to < end,
      report: null,
    },
  };
}

/** The link opens without the key, which is not sent: it is at another company's address. */
async function download(context: HistoryContext, link: string): Promise<string> {
  if (!URL.canParse(link) || new URL(link).protocol !== 'https:') {
    throw new ConnectorError('unexpected', `${NAME} gave no link to the report`);
  }
  const { status, text } = await sendForText(context, NAME, link);
  if (status !== 200) throw new ConnectorError('unexpected', `the report answered ${status}`);
  return text;
}

const AT = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})(\.\d+)?$/;

/** The rows of the card in a report: payments, refunds, cashback and what a card costs. */
export function cardPayments(csv: string, currency: string): ProviderBankPayment[] {
  const refOf = madeRefs();
  try {
    return readCsv(new TextEncoder().encode(csv))
      .rows.filter((row) => /\b(card|cashback)\b/i.test(row.cell('Action')))
      .flatMap((row) => toPayment(row, currency, refOf) ?? []);
  } catch (err) {
    // Its message can hold what a cell said.
    if (err instanceof FileProblem) throw new ConnectorError('unexpected', 'the report is no CSV');
    throw err;
  }
}

function toPayment(
  row: CsvRow,
  currency: string,
  refOf: ReturnType<typeof madeRefs>,
): ProviderBankPayment | null {
  if ((row.cell('Currency (Total)') || currency) !== currency) return null;
  const action = row.cell('Action');
  const time = row.cell('Time');
  const [, day, clock] = AT.exec(time) ?? [];
  const at = new Date(`${day}T${clock}Z`);
  const total = Decimal.safeParse(row.cell('Total'));
  if (Number.isNaN(at.getTime()) || !total.success) {
    throw new ConnectorError('unexpected', 'the report has a card payment that cannot be read');
  }
  const paid = /\b(debit|cost|fee)\b/i.test(action);
  const amount = minorOf(paid ? negated(absolute(total.data)) : total.data, currency);
  if (amount === 0) return null;
  const date = londonDay(at);
  const names = namesOf(row.cell('Merchant name'), row.cell('Notes'), action);
  const shop = row.cell('Merchant category');
  const id = row.cell('ID');
  return {
    ref: id === '' ? refOf(date, amount, `${time} ${names.payee}`) : `card:${id}`,
    date,
    amount,
    ...names,
    category: categoryOfShop(shop) ?? categoryOfWord(shop.replace(/\W+/g, '_'), amount),
  };
}
