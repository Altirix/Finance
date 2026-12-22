import { addDays, daysBetween, monthsBefore } from './dates';
import { namesText, plainText, type BankPayment } from './spending';

/*
 * Bills and other regular payments: when each is due, whether the bank has taken it, and what is
 * left in the account after it. docs/spending.md explains the rules.
 */

/** Stored as text: change the label, never the key. */
const PERIODS = {
  week: { label: 'Every week', days: 7 },
  two_weeks: { label: 'Every two weeks', days: 14 },
  four_weeks: { label: 'Every four weeks', days: 28 },
  month: { label: 'Every month', months: 1 },
  quarter: { label: 'Every three months', months: 3 },
  half_year: { label: 'Every six months', months: 6 },
  year: { label: 'Every year', months: 12 },
} as const satisfies Record<string, { label: string } & ({ days: number } | { months: number })>;
export type BillPeriod = keyof typeof PERIODS;
export const BILL_PERIODS = Object.keys(PERIODS) as [BillPeriod, ...BillPeriod[]];
export const billPeriodLabel = (every: BillPeriod): string => PERIODS[every].label;

/** How far ahead bills are shown, today included. */
export const BILL_DAYS = 31;
/** A bill that the bank has not taken is shown as late for this long. */
const LATE_DAYS = 7;
/** An account whose newest payment is older than this is not being read. */
const READ_DAYS = 14;

export interface Bill {
  id: string;
  accountId: string;
  name: string;
  /** Below zero for a bill, above zero for money that comes in, such as wages. */
  amount: number;
  every: BillPeriod;
  /** A day it is due. The others are counted from it, and none is before it. */
  startsOn: string;
  /** How the bank names it. */
  text: string;
}

/** The nth day it is due. The 31st is the last day of a shorter month, and the 31st again after. */
function dueDay(startsOn: string, every: BillPeriod, n: number): string {
  const period = PERIODS[every];
  return 'days' in period
    ? addDays(startsOn, n * period.days)
    : monthsBefore(startsOn, -n * period.months);
}

/** The days it is due, `from` and `to` included. */
export function dueDays(
  { startsOn, every }: Pick<Bill, 'startsOn' | 'every'>,
  from: string,
  to: string,
): string[] {
  const days: string[] = [];
  for (let n = 0; ; n += 1) {
    const day = dueDay(startsOn, every, n);
    if (day > to) return days;
    if (day >= from) days.push(day);
  }
}

/** The first day it is due from `today` on. */
export const nextDue = (bill: Pick<Bill, 'startsOn' | 'every'>, today: string): string =>
  bill.startsOn >= today
    ? bill.startsOn
    : (dueDays(bill, today, monthsBefore(today, -12))[0] ?? bill.startsOn);

/** The bank takes a payment some days early or late, over a weekend for one. */
const slackOf = (every: BillPeriod): number =>
  every === 'week' ? 2 : every === 'two_weeks' ? 5 : LATE_DAYS;

const isFor = (bill: Pick<Bill, 'text' | 'amount'>, payment: BankPayment): boolean =>
  bill.amount < 0 === payment.amount < 0 && namesText(payment, bill.text);

interface Due {
  bill: Bill;
  date: string;
}

/** The ones that no payment was found for. A payment settles one of them, the closest in amount. */
function unpaid(due: readonly Due[], payments: readonly BankPayment[]): Due[] {
  const used = new Set<string>();
  return due.filter(({ bill, date }) => {
    const away = (p: BankPayment) => Math.abs(daysBetween(date, p.date));
    const off = (p: BankPayment) => Math.abs(p.amount - bill.amount);
    const [found] = payments
      .filter((p) => !used.has(p.id) && away(p) <= slackOf(bill.every) && isFor(bill, p))
      .sort((a, b) => off(a) - off(b) || away(a) - away(b));
    if (found === undefined) return true;
    used.add(found.id);
    return false;
  });
}

export interface UpcomingBill {
  billId: string;
  date: string;
  amount: number;
  /** What the account should hold after it; null when its balance is not known. */
  after: number | null;
}

/**
 * What is still to come in one account, the first due first. While the bank's payments are read, a
 * bill counts until its payment is seen. Otherwise a bill due after the day of the balance counts.
 */
export function upcomingBills(
  bills: readonly Bill[],
  payments: readonly BankPayment[],
  balance: { date: string; amount: number } | null,
  today: string,
): UpcomingBill[] {
  const to = addDays(today, BILL_DAYS - 1);
  const isRead = payments.some((p) => p.date >= addDays(today, -READ_DAYS));
  const dueFrom = (from: string): Due[] =>
    bills
      .flatMap((bill) => dueDays(bill, from, to).map((date) => ({ bill, date })))
      .sort((a, b) =>
        a.date === b.date ? a.bill.amount - b.bill.amount : a.date < b.date ? -1 : 1,
      );
  const lateFrom = addDays(today, -LATE_DAYS);
  let due: Due[];
  if (isRead) {
    // The ones before are only there to take their own payments, so a late one cannot.
    due = unpaid(dueFrom(addDays(lateFrom, -BILL_DAYS)), payments).filter(
      (d) => d.date >= lateFrom,
    );
  } else {
    const earliest = addDays(today, -BILL_DAYS);
    const next = balance === null ? today : addDays(balance.date, 1);
    due = dueFrom(next > earliest ? next : earliest);
  }
  let left = balance?.amount ?? null;
  return due.map(({ bill, date }) => {
    left = left === null ? null : left + bill.amount;
    return { billId: bill.id, date, amount: bill.amount, after: left };
  });
}

/** The newest payment of a bill; null when none was found. */
export function lastPaid(bill: Bill, payments: readonly BankPayment[]): BankPayment | null {
  return payments
    .filter((p) => p.accountId === bill.accountId && isFor(bill, p))
    .reduce<BankPayment | null>(
      (last, p) => (last === null || p.date > last.date ? p : last),
      null,
    );
}

/** The gaps in days that fit a period, the first that fits wins. */
const GAPS: readonly { every: BillPeriod; least: number; most: number; times: number }[] = [
  { every: 'week', least: 7, most: 7, times: 4 },
  { every: 'two_weeks', least: 14, most: 14, times: 4 },
  { every: 'four_weeks', least: 28, most: 28, times: 4 },
  { every: 'month', least: 26, most: 35, times: 3 },
  { every: 'quarter', least: 85, most: 98, times: 3 },
  { every: 'half_year', least: 176, most: 190, times: 3 },
  { every: 'year', least: 358, most: 373, times: 2 },
];
/** Only the newest payments count: an old gap or price is no reason to miss a bill. */
const LOOK_AT = 5;
/** An amount may be this part above or below the middle one, as energy bills are. */
const AMOUNT_SLACK = 0.4;

const middle = (sorted: readonly number[]) => sorted[Math.floor(sorted.length / 2)] ?? 0;

/** The day of the month seen most often, the earlier of two: a weekend only moves it later. */
function usualDay(dates: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const date of dates) counts.set(date.slice(8), (counts.get(date.slice(8)) ?? 0) + 1);
  const [usual] = [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  return usual?.[0] ?? '01';
}

/** The last payment's day, moved to the usual day of the month. */
function anchorOf(dates: readonly string[], last: string): string {
  const usual = Number(usualDay(dates)) - Number(last.slice(8));
  // Early one month and late the next is one payment, so take the nearest month.
  const moved = addDays(last, usual);
  return Math.abs(usual) > 15 || moved.slice(0, 7) !== last.slice(0, 7) ? last : moved;
}

/** Payments that come back on a rhythm and are not a bill yet, the largest first. */
export function findRegular(
  payments: readonly BankPayment[],
  bills: readonly Bill[],
  today: string,
): Omit<Bill, 'id'>[] {
  const groups = new Map<string, BankPayment[]>();
  for (const p of payments) {
    const key = [p.accountId, p.amount < 0 ? 'out' : 'in', plainText(p.payee)].join('|');
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  return [...groups.values()]
    .flatMap((group) => {
      const newest = group.sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, LOOK_AT);
      const [last] = newest;
      if (last === undefined || plainText(last.payee) === '') return [];
      if (bills.some((b) => b.accountId === last.accountId && isFor(b, last))) return [];
      const dates = newest.map((p) => p.date);
      const gaps = dates.slice(1).map((date, i) => daysBetween(date, dates[i] ?? date));
      const fit = GAPS.find(
        (g) => dates.length >= g.times && gaps.every((gap) => gap >= g.least && gap <= g.most),
      );
      if (fit === undefined) return [];
      const { every } = fit;
      const usual = middle(newest.map((p) => p.amount).sort((a, b) => a - b));
      // Shopping can fall into a weekly rhythm; a bill then has the same amount each time.
      const slack = 'days' in PERIODS[every] ? 0 : Math.abs(usual) * AMOUNT_SLACK;
      if (newest.some((p) => Math.abs(p.amount - usual) > slack)) return [];
      const anchor = 'days' in PERIODS[every] ? last.date : anchorOf(dates, last.date);
      const startsOn = dueDay(anchor, every, 1);
      // Missed by more than a week: it has stopped.
      if (startsOn < addDays(today, -LATE_DAYS)) return [];
      const { accountId, payee, amount } = last;
      return [{ accountId, name: payee, amount, every, startsOn, text: payee }];
    })
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
}
