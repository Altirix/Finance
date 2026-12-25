import { accountGroupOf, holdsMoney, type AccountType } from './accounts';
import type { Growth, GrowthPoint } from './api/index';
import { daysBetween } from './dates';
import { isExternalFlow, type CashFlowKind, type OrderSide } from './ledger';

/*
 * How much of a change in value was growth. docs/gains.md explains the rules with an example.
 *
 * Everything is worked out between two recorded values of an account, because only then is it known
 * what the account was worth. A payment counts from the first value on or after its day.
 */

/** The balance of a bank account changes by spending, which is no loss: it has no growth. */
export const tracksGrowth = (type: AccountType): boolean =>
  holdsMoney(type) && accountGroupOf(type) !== 'cash';

export interface ValueOnDay {
  date: string;
  value: number;
}

export interface FlowOnDay {
  date: string;
  kind: CashFlowKind;
  /** Above zero into the account. */
  amount: number;
}

/** What happened between one recorded value and the next. */
interface GrowthStep extends ValueOnDay {
  /** Put in less taken out, without the government bonus. */
  paidIn: number;
  bonus: number;
  /** Dividends and interest. Already part of `gain`. */
  income: number;
  /** Fees and taxes, above zero. Already taken off `gain`. */
  costs: number;
  gain: number;
  /** The money that was at work on average, which the gain is a percentage of. */
  capital: number;
  /** Each payment of the step on its own day: `paidIn` and `bonus` together. */
  moved: readonly { date: string; amount: number }[];
}

export interface AccountHistory {
  /**
   * The first recorded value. Growth before it is not known. For a period, `date` is its first day
   * and `recordedOn` the day of the value it starts with.
   */
  start: ValueOnDay & { recordedOn?: string };
  steps: GrowthStep[];
  /** Whether any payment in or out is recorded. Without one, a payment looks like growth. */
  hasPayments: boolean;
}

export interface RecordedValue extends ValueOnDay {
  /** The value leaves out the cash, because it is not known. */
  withoutCash?: boolean;
  /** The cash in the value. Null or left out: not known. */
  cash?: number | null;
}

export interface OrderOnDay {
  date: string;
  side: OrderSide;
  total: number;
  fees: number;
}

const byDate = (a: { date: string }, b: { date: string }) =>
  a.date < b.date ? -1 : a.date > b.date ? 1 : 0;

const total = <T>(items: readonly T[], amount: (item: T) => number): number =>
  items.reduce((sum, item) => sum + amount(item), 0);

/**
 * Gives the items up to each day that were not given before. Days must be asked for in rising
 * order. A long history has thousands of values and payments, too many to go through for each day.
 */
function inTurn<T extends { date: string }>(items: readonly T[]): (day: string) => T[] {
  const sorted = [...items].sort(byDate);
  let at = 0;
  return (day) => {
    const from = at;
    while ((sorted[at]?.date ?? '9') <= day) at += 1;
    return sorted.slice(from, at);
  };
}

/** The history of one account, or null when it has no value. */
export function accountHistory(
  values: readonly RecordedValue[],
  flows: readonly FlowOnDay[],
  orders: readonly OrderOnDay[] = [],
): AccountHistory | null {
  const [start, ...later] = [...values].sort(byDate);
  if (start === undefined) return null;
  let hasPayments = flows.some((f) => isExternalFlow(f.kind));
  let before = start;
  const flowsTo = inTurn(flows);
  const ordersTo = inTurn(orders);
  // What came before the first value is in it.
  flowsTo(start.date);
  ordersTo(start.date);
  const steps = later.map((now): GrowthStep => {
    const mine = flowsTo(now.date);
    const made = ordersTo(now.date);
    const ofKinds = (...kinds: CashFlowKind[]) =>
      total(mine, (f) => (kinds.includes(f.kind) ? f.amount : 0));
    const cash = cashAppeared(before, now);
    const byOrders = cash !== null;
    if (byOrders && made.length > 0) hasPayments = true;
    const moved = byOrders
      ? movedWithoutCash(now.date, cash, made, mine)
      : mine.filter((f) => isExternalFlow(f.kind)).map(({ date, amount }) => ({ date, amount }));
    const added = total(moved, (m) => m.amount);
    const bonus = byOrders ? 0 : ofKinds('government_bonus');
    const step = {
      date: now.date,
      value: now.value,
      paidIn: added - bonus,
      bonus,
      income: ofKinds('dividend', 'interest'),
      costs: total(made, (o) => o.fees) - ofKinds('fee', 'tax'),
      gain: now.value - before.value - added,
      capital: averageCapital(before, now.date, moved),
      moved,
    };
    before = now;
    return step;
  });
  return { start: { date: start.date, value: start.value }, steps, hasPayments };
}

/**
 * How much of the change in value is cash that was not in it before, or no longer is. Null when both
 * values have the cash, or when it cannot be told: then only payments explain a change.
 */
function cashAppeared(before: RecordedValue, now: RecordedValue): number | null {
  if (before.withoutCash !== true && now.withoutCash !== true) return null;
  const [then, later] = [before, now].map((v) => (v.withoutCash === true ? 0 : (v.cash ?? null)));
  return then == null || later == null ? null : later - then;
}

/**
 * Without the cash, money reaches the value when something is bought and leaves it on a sale. What
 * the investments paid out leaves it too, and fees are paid from outside it.
 */
function movedWithoutCash(
  day: string,
  cash: number,
  orders: readonly OrderOnDay[],
  flows: readonly FlowOnDay[],
): { date: string; amount: number }[] {
  return [
    ...orders.map((o) => ({ date: o.date, amount: o.side === 'buy' ? o.total : -o.total })),
    ...flows
      .filter((f) => !isExternalFlow(f.kind))
      .map(({ date, amount }) => ({ date, amount: 0 - amount })),
    ...(cash === 0 ? [] : [{ date: day, amount: cash }]),
  ];
}

/**
 * The value before, plus each payment for the part of the time it was there (the modified Dietz
 * method). Money comes in at the start of its day and leaves at the end of it. An account that was
 * empty starts with its first payment, so the empty time does not count.
 */
function averageCapital(
  before: ValueOnDay,
  end: string,
  moved: readonly { date: string; amount: number }[],
): number {
  const first = [...moved].sort(byDate)[0];
  const empty = before.value <= 0 && first !== undefined;
  const days = empty ? daysBetween(first.date, end) + 1 : daysBetween(before.date, end);
  return (
    Math.max(0, before.value) +
    total(moved, (f) => {
      const there = daysBetween(f.date, end) + (f.amount > 0 ? 1 : 0);
      return (f.amount * there) / days;
    })
  );
}

/** One year or less is not turned into a yearly rate: it would only repeat or exaggerate it. */
const LEAP_YEAR_DAYS = 366;

/**
 * The growth of one or more accounts of one currency together, since `from` or since the first
 * value. Null when there is no value at all.
 */
export function growthOf(
  histories: readonly AccountHistory[],
  from: string | null = null,
): Growth | null {
  const lines = histories.map((history) => since(history, from));
  const days = [
    ...new Set(lines.flatMap((l) => [l.start.date, ...l.steps.map((s) => s.date)])),
  ].sort();
  const firstDay = days[0];
  const lastDay = days.at(-1);
  if (firstDay === undefined || lastDay === undefined) return null;

  const sums = { start: 0, paidIn: 0, bonus: 0, income: 0, costs: 0, gain: 0 };
  // The return of each day multiplied together, so when money was paid in makes no difference.
  let factor: number | null = 1;
  const open = lines.map((line) => ({ ...line, at: 0, value: null as number | null }));
  const points = days.map((date): GrowthPoint => {
    let gain = 0;
    let capital = 0;
    for (const line of open) {
      const step = line.steps[line.at];
      if (line.value === null) {
        if (line.start.date !== date) continue;
        line.value = line.start.value;
        sums.start += line.value;
      } else if (step?.date === date) {
        line.at += 1;
        line.value = step.value;
        sums.paidIn += step.paidIn;
        sums.bonus += step.bonus;
        sums.income += step.income;
        sums.costs += step.costs;
        gain += step.gain;
        capital += step.capital;
      } else {
        capital += Math.max(0, line.value);
      }
    }
    sums.gain += gain;
    if (gain !== 0 && factor !== null) {
      const part: number = capital > 0 ? 1 + gain / capital : -1;
      factor = part < 0 ? null : factor * part;
    }
    return {
      date,
      value: total(open, (line) => line.value ?? 0),
      added: sums.start + sums.paidIn + sums.bonus,
    };
  });

  const length = daysBetween(firstDay, lastDay);
  const returned = length === 0 || factor === null ? null : factor - 1;
  return {
    summary: {
      from: firstDay,
      to: lastDay,
      ...sums,
      value: points.at(-1)?.value ?? 0,
      returned,
      yearly:
        returned === null || length <= LEAP_YEAR_DAYS
          ? null
          : (1 + returned) ** (365.25 / length) - 1,
      hasPayments: histories.every((h) => h.hasPayments),
    },
    points,
  };
}

/** The part of a history after `from`, which starts with the value the account had on that day. */
export function since(history: AccountHistory, from: string | null): AccountHistory {
  if (from === null || history.start.date > from) return history;
  const at = history.steps.filter((step) => step.date <= from).length;
  const { value, date } = history.steps[at - 1] ?? history.start;
  const start = { date: from, value, recordedOn: date };
  return { ...history, start, steps: history.steps.slice(at) };
}
