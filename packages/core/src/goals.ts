import type { AccountType } from './accounts';
import { limitsOf, taxYearOf } from './allowances';
import { daysBetween, monthsBefore } from './dates';
import { isExternalFlow, type CashFlowKind } from './ledger';
import { tracksGrowth, type FlowOnDay, type OrderOnDay, type RecordedValue } from './growth';
import { MAX_MINOR_AMOUNT } from './money/limits';

/*
 * Whether an account will reach the amount wanted by a day, if as much goes in as lately. Amounts
 * are minor units of the account's currency. docs/goals.md explains the rules with an example.
 */

export interface Goal {
  target: number;
  /** The day to have it by. */
  date: string;
  /** Yearly growth or interest to count on, in percent, as decimal text. */
  growth: string;
}

export const GOAL_STATES = ['reached', 'on_track', 'behind', 'new', 'missed'] as const;
/** `new`: too little history to know the pace. `missed`: the day has passed. */
export type GoalState = (typeof GOAL_STATES)[number];

export interface GoalProgress {
  state: GoalState;
  /** The newest value. */
  value: number;
  /** What goes in each month on average, a Lifetime ISA's bonus included. Null: not known. */
  pace: number | null;
  /** What there will be on the day at that pace. */
  expected: number | null;
  /** What has to go in each month from now on. Null once the goal is reached or its day is past. */
  needed: number | null;
  /** For a Lifetime ISA: the part of `needed` that the person pays, the bonus being the rest. */
  own: number | null;
  /** `own` is more than a Lifetime ISA can take in a year. */
  aboveLimit: boolean;
}

/** What is recorded of one account. */
export interface AccountRecords {
  values: readonly RecordedValue[];
  flows: readonly FlowOnDay[];
  orders: readonly OrderOnDay[];
}

/** The pace is the average of this many months, or of fewer when the account is newer. */
export const PACE_MONTHS = 12;
/** With less history than this, one payment would say too much. */
export const MIN_PACE_MONTHS = 3;
const DAYS_A_MONTH = 365.25 / 12;
/** What the government adds to each pound paid into a Lifetime ISA. */
const LIFETIME_BONUS = 0.25;

const PAID: ReadonlySet<CashFlowKind> = new Set([
  'contribution',
  'withdrawal',
  'employer_contribution',
  'tax_relief',
  'government_bonus',
]);
const MOVED: ReadonlySet<CashFlowKind> = new Set(['transfer_in', 'transfer_out']);

/** What one unit becomes in `months`, and what one unit paid in each month comes to. */
function growthOver(months: number, yearly: string): { kept: number; paid: number } {
  const monthly = (1 + Number(yearly) / 100) ** (1 / 12) - 1;
  const kept = (1 + monthly) ** months;
  return { kept, paid: monthly === 0 ? months : (kept - 1) / monthly };
}

/** The payment each month that takes `start` to `end`. */
function monthlyFor(start: number, end: number, months: number, yearly: string): number {
  const { kept, paid } = growthOver(months, yearly);
  return (end - start * kept) / paid;
}

/** Whole months from one day to a later one, and at least one. */
function monthsUntil(today: string, date: string): number {
  const index = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7));
  const early = date.slice(8) < today.slice(8) ? 1 : 0;
  return Math.max(1, index(date) - index(today) - early);
}

/** What goes in each month, or null when the account is too new to say. */
function paceOf(
  type: AccountType,
  { flows, orders }: AccountRecords,
  values: readonly RecordedValue[],
  growth: string,
  today: string,
): number | null {
  const [first] = values;
  const last = values.at(-1);
  if (first === undefined || last === undefined) return null;
  if (first.date > monthsBefore(today, MIN_PACE_MONTHS)) return null;
  const yearAgo = monthsBefore(today, PACE_MONTHS);
  const from = first.date > yearAgo ? first.date : yearAgo;
  const months = daysBetween(from, today) / DAYS_A_MONTH;

  const inTime = ({ date }: { date: string }) => date > from && date <= today;
  const sumOf = (kinds: ReadonlySet<CashFlowKind>) =>
    flows.reduce((sum, f) => sum + (kinds.has(f.kind) && inTime(f) ? f.amount : 0), 0);
  // A transfer brings its money once, so it says nothing about the months to come.
  const moved = sumOf(MOVED);
  if (flows.some((f) => PAID.has(f.kind) && inTime(f))) {
    if (type !== 'isa_lifetime') return sumOf(PAID) / months;
    // The bonus comes weeks later and is not always recorded, so it is worked out.
    const paidIn = sumOf(new Set(['contribution']));
    return (paidIn * (1 + LIFETIME_BONUS) + sumOf(new Set(['withdrawal']))) / months;
  }
  if (last.withoutCash === true) {
    const bought = orders
      .filter(inTime)
      .reduce((sum, o) => sum + (o.side === 'buy' ? o.total : -o.total), 0);
    // What the account earned itself is not paid in when it buys more.
    const earned = flows.reduce(
      (sum, f) => sum + (!isExternalFlow(f.kind) && inTime(f) ? f.amount : 0),
      0,
    );
    return (bought - moved - earned) / months;
  }
  // Investments with no payments recorded: what they grew by is not money paid in.
  if (tracksGrowth(type) && type !== 'isa_cash') return 0;
  const start = values.findLast((v) => v.date <= from) ?? first;
  return monthlyFor(start.value + moved, last.value, months, growth);
}

export function goalProgress(
  goal: Goal,
  type: AccountType,
  records: AccountRecords,
  today: string,
): GoalProgress {
  const values = [...records.values].sort((a, b) => (a.date < b.date ? -1 : 1));
  const value = values.at(-1)?.value ?? 0;
  const pace = paceOf(type, records, values, goal.growth, today);
  const progress = {
    value,
    pace: pace === null ? null : Math.round(pace),
    expected: null,
    needed: null,
    own: null,
    aboveLimit: false,
  };
  if (value >= goal.target) return { ...progress, state: 'reached' };
  if (goal.date < today) return { ...progress, state: 'missed' };

  const months = monthsUntil(today, goal.date);
  const { kept, paid } = growthOver(months, goal.growth);
  // Less than a hundredth of a penny is a rounding error of the sums.
  const up = (amount: number) => Math.ceil(amount - 0.01);
  const needed = Math.max(0, up(monthlyFor(value, goal.target, months, goal.growth)));
  const own = type === 'isa_lifetime' ? up(needed / (1 + LIFETIME_BONUS)) : null;
  const most = MAX_MINOR_AMOUNT;
  return {
    ...progress,
    state: progress.pace === null ? 'new' : progress.pace >= needed ? 'on_track' : 'behind',
    expected:
      progress.pace === null
        ? null
        : Math.min(most, Math.max(0, Math.round(value * kept + progress.pace * paid))),
    needed,
    own,
    aboveLimit: own !== null && own * 12 > limitsOf(taxYearOf(today)).limits.lifetimeIsa,
  };
}
