import { accountGroupOf, holdsMoney, type AccountType } from './accounts';
import { ALLOWANCE_CURRENCY } from './allowances';
import { monthsBefore } from './dates';
import {
  BANDS_FROZEN_UNTIL,
  incomeTax,
  LUMP_SUM_ALLOWANCE,
  monthlySteps,
  pensionNeeded,
  taxedShare,
  taxSteps,
  type TaxStep,
} from './pension-tax';

/*
 * How long the money could last after the person stops work, tried on many made-up futures.
 * docs/forecast.md explains the rules. Results are estimates in today's money, so the sums inside
 * use plain numbers; only what comes in and goes out is whole pence.
 */

/** Futures that are tried. Even: each one has a mirror image, where every rise is a fall. */
export const FORECAST_RUNS = 1000;
/** The advice is what lasts in this share of the futures. */
export const FORECAST_SURE = 0.9;
/** A Lifetime ISA can be used for anything from this age, without the 25% charge. */
export const LIFETIME_ISA_AGE = 60;
/** From 6 April 2028. */
export const PENSION_AGE = 57;
/** The full new State Pension of 2026/27: 52 weeks of £241.30. */
export const FULL_STATE_PENSION = 1_254_760;

export interface ForecastPlan {
  bornOn: string;
  stopAge: number;
  /** The age the money has to reach. */
  untilAge: number;
  /** A year, from the day work stops, after tax. */
  spending: number;
  /** Paid in each month until then: by the person, an employer and as tax relief. */
  pensionMonthly: number;
  otherMonthly: number;
  /** A year. */
  statePension: number;
  statePensionAge: number;
  /** When the person's own pensions open. */
  pensionAge: number;
  /** Yearly growth above inflation, in percent, as decimal text. Half the futures do better. */
  growth: string;
  /** How far a usual year is from that, in percent. */
  swing: string;
  countSavings: boolean;
  countCrypto: boolean;
  /** Scotland has Income Tax bands of its own. */
  scottishTax: boolean;
}

/** What there is, by when it can be used and whether it goes up and down. */
export const FORECAST_POTS = ['cash', 'open', 'lifetime', 'pension'] as const;
export type ForecastPot = (typeof FORECAST_POTS)[number];
export type PotAmounts = Record<ForecastPot, number>;

/** One in ten futures is below `low`, half are below `middle`, one in ten is above `high`. */
export interface Spread {
  low: number;
  middle: number;
  high: number;
}

export interface Forecast {
  /** The share of the futures in which the money lasts, 0 to 1. */
  lasts: number;
  /** The share that runs short while there is still money in a pension or Lifetime ISA not open yet. */
  locked: number;
  /** The age by which one in ten futures has run short; null when fewer do. */
  shortAge: number | null;
  /** From today, a year apart, up to the last age. `usual` holds the middle four in ten futures. */
  years: (Spread & { date: string; age: number; usual: [number, number] })[];
  /** What there is on the day work stops. */
  atStop: Spread;
  /** The same by pot, in the middle future. */
  potsAtStop: PotAmounts;
  /** The most to spend a year, in whole hundreds of pounds, that lasts in nine out of ten. */
  mostSpending: number;
  /** The earliest age to stop work at that lasts in nine out of ten; null when there is none. */
  earliestStop: number | null;
}

/** The State Pension age as the law has it now, in whole years. */
export const statePensionAgeOf = (bornOn: string): number =>
  bornOn < '1960-04-06' ? 66 : bornOn < '1977-04-06' ? 67 : 68;

/** The person's age on a day, in whole months. */
export function ageInMonths(bornOn: string, day: string): number {
  const [bornYear = 0, bornMonth = 1, bornDate = 1] = bornOn.split('-').map(Number);
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number);
  return (year - bornYear) * 12 + month - bornMonth - (date < bornDate ? 1 : 0);
}

interface PotAccount {
  type: AccountType;
  currency: string;
  latest: { amount: number } | null;
}

/** The pot an account counts in; null when it is left out. */
export function potOf(
  { type, currency }: Pick<PotAccount, 'type' | 'currency'>,
  plan: Pick<ForecastPlan, 'countSavings' | 'countCrypto'>,
): ForecastPot | null {
  if (currency !== ALLOWANCE_CURRENCY || type === 'current') return null;
  if (!holdsMoney(type)) return null;
  if (type === 'isa_cash') return 'cash';
  if (type === 'savings') return plan.countSavings ? 'cash' : null;
  if (type === 'crypto') return plan.countCrypto ? 'open' : null;
  if (type === 'isa_lifetime') return 'lifetime';
  return accountGroupOf(type) === 'pensions' ? 'pension' : 'open';
}

export function potsOf(
  accounts: readonly PotAccount[],
  plan: Pick<ForecastPlan, 'countSavings' | 'countCrypto'>,
): PotAmounts {
  const pots: PotAmounts = { cash: 0, open: 0, lifetime: 0, pension: 0 };
  for (const account of accounts) {
    const pot = potOf(account, plan);
    if (pot !== null) pots[pot] += Math.max(0, account.latest?.amount ?? 0);
  }
  return pots;
}

/** Numbers from 0 up to 1 that look random and are the same each time (mulberry32). */
function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** What investments are multiplied by in each month of each future, one future after another. */
function monthlyGrowth(runs: number, months: number, growth: string, swing: string): Float64Array {
  const usual = Math.log(1 + Number(growth) / 100) / 12;
  const spread = Number(swing) / 100 / Math.sqrt(12);
  const random = randomFrom(1);
  const factors = new Float64Array(runs * months);
  const mirror = factors.length / 2;
  for (let i = 0; i < mirror; i += 1) {
    // Box and Muller's way from even to normally distributed numbers.
    const shock =
      spread * Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
    factors[i] = Math.exp(usual + shock);
    factors[mirror + i] = Math.exp(usual - shock);
  }
  return factors;
}

/** The plan in months from today. */
interface Course {
  months: number;
  pots: PotAmounts;
  pensionMonthly: number;
  otherMonthly: number;
  /** After tax. */
  spending: number;
  /** Before tax. */
  statePension: number;
  taxSteps: readonly TaxStep[];
  /** The first month of each; 0 or less when it has begun. */
  stop: number;
  statePensionFrom: number;
  lifetimeFrom: number;
  pensionFrom: number;
}

/** Half a penny: less than this is a rounding error of the sums, not a shortage. */
const NOTHING = 0.5;

interface RunEnd {
  /** The first month without enough money, or null. */
  short: number | null;
  /** There was still money in a pot that is not open yet. */
  locked: boolean;
}

/**
 * One future, month by month. `see` gets what there is at the start of each year, on the day
 * work stops, and at the end.
 * The amounts are plain variables, as this runs millions of times while a screen waits.
 */
function follow(
  course: Course,
  factors: Float64Array,
  run: number,
  see?: (month: number, pots: PotAmounts) => void,
): RunEnd {
  const { months, stop, spending, statePension, pensionMonthly, otherMonthly } = course;
  const { statePensionFrom, lifetimeFrom, pensionFrom } = course;
  let { cash, open, lifetime, pension } = course.pots;
  let taxFreeLeft = LUMP_SUM_ALLOWANCE;
  const statePensionLeft = statePension - incomeTax(statePension, course.taxSteps);
  const end: RunEnd = { short: null, locked: false };
  for (let month = 0; month < months; month += 1) {
    if (see !== undefined && (month === stop || month % 12 === 0)) {
      see(month, { cash, open, lifetime, pension });
    }
    if (month < stop) {
      pension += pensionMonthly;
      open += otherMonthly;
    } else {
      const hasState = month >= statePensionFrom;
      let need = Math.max(0, spending - (hasState ? statePensionLeft : 0));
      let taken = Math.min(cash, need);
      cash -= taken;
      need -= taken;
      taken = Math.min(open, need);
      open -= taken;
      need -= taken;
      taken = month < lifetimeFrom ? 0 : Math.min(lifetime, need);
      lifetime -= taken;
      need -= taken;
      if (need > 0 && month >= pensionFrom) {
        // From here on, before tax.
        need = pensionNeeded(need, hasState ? statePension : 0, taxFreeLeft, course.taxSteps);
        taken = Math.min(pension, need);
        pension -= taken;
        need -= taken;
        taxFreeLeft -= taken * (1 - taxedShare(taxFreeLeft));
      }
      if (need > NOTHING && end.short === null) {
        end.short = month;
        end.locked = lifetime + pension > NOTHING;
        if (see === undefined) return end;
      }
    }
    // Cash keeps up with prices and no more, so in today's money it stays as it is.
    const factor = factors[run * months + month] ?? 1;
    open *= factor;
    lifetime *= factor;
    pension *= factor;
  }
  see?.(months, { cash, open, lifetime, pension });
  return end;
}

/**
 * The last of `low` to `high` at which enough futures last; null when `low` is too much already. A
 * future that runs short at one of them does so at every later one, so each step looks only at the
 * futures that can still differ.
 */
function lastSure(
  runs: number,
  low: number,
  high: number,
  runsShort: (n: number, run: number) => boolean,
): number | null {
  const allowed = Math.round(runs * (1 - FORECAST_SURE));
  let open = Array.from({ length: runs }, (_, run) => run);
  let failed = 0;
  let [good, bad] = [low - 1, high + 1];
  while (bad - good > 1) {
    const middle = Math.floor((good + bad) / 2);
    const short = open.filter((run) => runsShort(middle, run));
    if (failed + short.length > allowed) {
      bad = middle;
      open = short;
    } else {
      good = middle;
      failed += short.length;
      const gone = new Set(short);
      open = open.filter((run) => !gone.has(run));
    }
  }
  return good < low ? null : good;
}

const LOW = 0.1;
const HIGH = 0.9;
const USUAL = [0.3, 0.7] as const;
const HUNDRED_POUNDS = 100_00;

function spreadOf(amounts: Float64Array): Spread & { usual: [number, number] } {
  const sorted = amounts.slice().sort();
  const at = (part: number) => Math.round(sorted[Math.round(part * (sorted.length - 1))] ?? 0);
  return { low: at(LOW), middle: at(0.5), high: at(HIGH), usual: [at(USUAL[0]), at(USUAL[1])] };
}

const totalOf = (pots: Readonly<PotAmounts>) =>
  pots.cash + pots.open + pots.lifetime + pots.pension;

const yearlySteps = (plan: ForecastPlan, today: string) =>
  taxSteps(plan.scottishTax, ageInMonths(today, BANDS_FROZEN_UNTIL));

/** The tax of one year in which pensions pay for all the spending; null when no year is like it. */
export interface PensionTax {
  /** Before the State Pension starts. */
  before: number | null;
  /** With the State Pension, and the tax on that too. */
  after: number | null;
}

export function pensionTaxOf(plan: ForecastPlan, today: string): PensionTax {
  const steps = yearlySteps(plan, today);
  const taxWith = (state: number) => {
    const stateTax = incomeTax(state, steps);
    const need = Math.max(0, plan.spending - (state - stateTax));
    return Math.round(stateTax + pensionNeeded(need, state, LUMP_SUM_ALLOWANCE, steps) - need);
  };
  const ageNow = Math.floor(ageInMonths(plan.bornOn, today) / 12);
  const from = Math.max(plan.stopAge, plan.pensionAge, ageNow);
  const stateFrom = plan.statePension === 0 ? plan.untilAge : plan.statePensionAge;
  return {
    before: from < Math.min(stateFrom, plan.untilAge) ? taxWith(0) : null,
    after: Math.max(from, stateFrom) < plan.untilAge ? taxWith(plan.statePension) : null,
  };
}

/** Null when the person has reached the last age of the plan already. `runs`: fewer, for a test. */
export function forecast(
  plan: ForecastPlan,
  pots: PotAmounts,
  today: string,
  runs = FORECAST_RUNS,
): Forecast | null {
  const age = ageInMonths(plan.bornOn, today);
  const until = (years: number) => years * 12 - age;
  const months = until(plan.untilAge);
  if (months <= 0) return null;
  const course: Course = {
    months,
    pots,
    pensionMonthly: plan.pensionMonthly,
    otherMonthly: plan.otherMonthly,
    spending: plan.spending / 12,
    statePension: plan.statePension / 12,
    taxSteps: monthlySteps(yearlySteps(plan, today)),
    stop: until(plan.stopAge),
    statePensionFrom: until(plan.statePensionAge),
    lifetimeFrom: until(LIFETIME_ISA_AGE),
    pensionFrom: until(plan.pensionAge),
  };
  const factors = monthlyGrowth(runs, months, plan.growth, plan.swing);
  const stop = Math.max(0, course.stop);

  const eachRun = () => new Float64Array(runs);
  const marks = Array.from({ length: Math.floor(months / 12) + 1 }, eachRun);
  const atStop = eachRun();
  const potsAtStop = { cash: eachRun(), open: eachRun(), lifetime: eachRun(), pension: eachRun() };
  const ends = Array.from({ length: runs }, (_, run) =>
    follow(course, factors, run, (month, now) => {
      const mark = month % 12 === 0 ? marks[month / 12] : undefined;
      if (mark !== undefined) mark[run] = totalOf(now);
      if (month !== stop) return;
      atStop[run] = totalOf(now);
      for (const pot of FORECAST_POTS) potsAtStop[pot][run] = now[pot];
    }),
  );

  const shorts = ends.flatMap((e) => e.short ?? []).sort((a, b) => a - b);
  const oneInTen = shorts[Math.round(runs * LOW) - 1];
  const runsShort = (changed: Partial<Course>, run: number) =>
    follow({ ...course, ...changed }, factors, run).short !== null;
  const stopSpread = spreadOf(atStop);
  // More than this a year empties nine futures out of ten in the first one.
  const tooMuch = Math.ceil((2 * stopSpread.high + plan.statePension) / HUNDRED_POUNDS);
  const mostHundreds = lastSure(runs, 1, tooMuch, (hundreds, run) =>
    runsShort({ spending: (hundreds * HUNDRED_POUNDS) / 12 }, run),
  );
  const ageNow = Math.floor(age / 12);
  // Counted down from the last age: the later work stops, the easier it is.
  const yearsEarlier = lastSure(runs, 1, plan.untilAge - ageNow, (years, run) =>
    runsShort({ stop: until(plan.untilAge - years) }, run),
  );
  return {
    lasts: 1 - shorts.length / runs,
    locked: ends.filter((e) => e.locked).length / runs,
    shortAge: oneInTen === undefined ? null : Math.floor((age + oneInTen) / 12),
    years: marks.map((amounts, year) => ({
      date: monthsBefore(today, -12 * year),
      age: ageNow + year,
      ...spreadOf(amounts),
    })),
    atStop: stopSpread,
    potsAtStop: {
      cash: spreadOf(potsAtStop.cash).middle,
      open: spreadOf(potsAtStop.open).middle,
      lifetime: spreadOf(potsAtStop.lifetime).middle,
      pension: spreadOf(potsAtStop.pension).middle,
    },
    mostSpending: (mostHundreds ?? 0) * HUNDRED_POUNDS,
    earliestStop: yearsEarlier === null ? null : plan.untilAge - yearsEarlier,
  };
}
