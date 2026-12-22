import { taxYearOf } from './allowances';
import { decimalToScaled } from './decimal';
import type { TaxBand } from './interest';
import { divRound } from './money/rounding';

/*
 * How much to pay into which regular saver each month, for the most interest after tax. Amounts are
 * pence. docs/regular-savers.md explains the rules and gives an example.
 */

/** The plan looks this many months ahead, this month included. */
export const PLAN_MONTHS = 12;

export interface RegularSaver {
  id: string;
  name: string;
  /** The yearly rate (AER) in percent, as decimal text with at most two places. */
  rate: string;
  monthlyMax: number;
  /** What has to be paid in every month. 0: a month can be skipped. */
  monthlyMin: number;
  /** Money can be taken out before the end without losing interest. */
  withdrawals: boolean;
  /** How long it lasts once opened. */
  termMonths: number;
  /** Null: not opened yet. */
  opened: {
    endsOn: string;
    balance: number;
    /** This month's payment is already in the balance. The month as "2026-12", or null. */
    paidMonth: string | null;
  } | null;
}

/** The money there is to save, and where it waits. */
export interface SaverMoney {
  /** What can be paid in now, in easy access until then. */
  available: number;
  /** What is added each month, from next month on. */
  monthly: number;
  /** The yearly rate of the easy-access account, as `RegularSaver.rate`. */
  easyRate: string;
  /** The easy-access account is a cash ISA. */
  easyTaxFree: boolean;
  /** The tax on more interest. Null: none, as it stays within the savings allowance. */
  taxBand: TaxBand | null;
}

export interface SaverResult {
  id: string;
  /** `ended`: its last day has passed. `low`: easy access pays as much or more after tax. */
  state: 'used' | 'unused' | 'low' | 'ended';
  paidIn: number;
  /** On what the plan pays in, up to the end of the plan. Before tax. */
  interest: number;
  /** The month it ends, as "2027-12". */
  endMonth: string;
}

export interface PlanMonth {
  /** Such as "2026-12". */
  month: string;
  payments: { id: string; amount: number }[];
  /** What waits in easy access after the payments. */
  left: number;
}

export interface SaverPlan {
  months: PlanMonth[];
  savers: SaverResult[];
  /** What the money earns with the plan, and if all of it stayed in easy access. After tax. */
  interest: number;
  easyInterest: number;
  /** What the plan earns that counts towards the savings allowance, before tax. */
  taxable: { savers: number; easy: number };
  /** What more could go into better-paying savers this month, if there were the money. */
  roomNow: number;
  /** Savers that are open and must be paid every month need more than there is. */
  short: boolean;
}

/** In hundredths of a percent, from the tax year on. Newest first. */
const SAVINGS_TAX: readonly { from: number; rates: Readonly<Record<TaxBand, number>> }[] = [
  { from: 2027, rates: { basic: 2200, higher: 4200, additional: 4700 } },
  { from: 0, rates: { basic: 2000, higher: 4000, additional: 4500 } },
];
const WHOLE = 10_000;

/** The tax on interest paid on `day`, in hundredths of a percent. */
export function savingsTaxRate(band: TaxBand | null, day: string): number {
  const year = taxYearOf(day);
  return band === null ? 0 : (SAVINGS_TAX.find((r) => year >= r.from)?.rates[band] ?? 0);
}

/** "2026-12" plus 1 is "2027-01". */
export function addMonths(month: string, count: number): string {
  const [year = 0, number = 1] = month.split('-').map(Number);
  const index = year * 12 + number - 1 + count;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
}

function monthsBetween(from: string, to: string): number {
  const index = (month: string) => {
    const [year = 0, number = 1] = month.split('-').map(Number);
    return year * 12 + number;
  };
  return index(to) - index(from);
}

const hundredths = (rate: string) => Number(decimalToScaled(rate) / 10n ** 16n);

/** One saver as the search sees it. */
interface Pot {
  saver: RegularSaver;
  ended: boolean;
  /** Months from now to its last one, and to the last one the plan sees. */
  lasts: number;
  end: number;
  /** What a penny gains in a month over easy access, after tax. */
  gain: number;
  /** The first month a payment can go in: 1 when this month's is already made. */
  first: number;
  /** Open, with a payment due every month. */
  fixed: boolean;
}

/** One possible payment: from easy access in month `from`, back there in month `to`. */
interface Payment {
  pot: Pot;
  from: number;
  to: number;
  least: number;
  most: number;
  gain: number;
  amount: number;
}

interface Found {
  payments: Payment[];
  /** What waits in easy access in each month. */
  held: number[];
  gained: number;
}

/**
 * The best payments when the savers in `open` get at least their monthly minimum. Null: there is
 * not enough money for that.
 *
 * It starts with the minimums and moves money for as long as that gains something. A move is a
 * round trip through the months: into a saver, out of another, or waiting in easy access. No round
 * trip that gains is left exactly when the plan is the best one (negative cycle cancelling).
 */
function bestPayments(
  pots: readonly Pot[],
  arriving: readonly number[],
  open: ReadonlySet<Pot>,
): Found | null {
  const payments = pots.flatMap((pot) =>
    Array.from({ length: Math.max(0, pot.end - pot.first) }, (_, i): Payment => {
      const from = pot.first + i;
      const least = open.has(pot) ? pot.saver.monthlyMin : 0;
      return {
        pot,
        from,
        to: pot.end,
        least,
        most: pot.gain > 0 ? pot.saver.monthlyMax : least,
        gain: pot.gain * (pot.end - from),
        amount: least,
      };
    }),
  );
  const held: number[] = [];
  let cash = 0;
  for (let month = 0; month < PLAN_MONTHS; month += 1) {
    cash += arriving[month] ?? 0;
    for (const p of payments) {
      if (p.to === month) cash += p.amount;
      if (p.from === month) cash -= p.amount;
    }
    if (cash < 0) return null;
    held.push(cash);
  }

  const move = (payment: Payment, amount: number) => {
    payment.amount += amount;
    for (let month = payment.from; month < payment.to; month += 1) {
      held[month] = (held[month] ?? 0) - amount;
    }
  };
  // Most of the way in one pass: the largest gains first.
  for (const p of [...payments].sort((a, b) => b.gain - a.gain)) {
    move(p, Math.min(p.most - p.amount, ...held.slice(p.from, p.to)));
  }
  while (improve(payments, held));
  return {
    payments,
    held,
    gained: payments.reduce((sum, p) => sum + p.amount * p.gain, 0),
  };
}

interface Step {
  from: number;
  to: number;
  gain: number;
  room: number;
  take: (amount: number) => void;
}

/** Makes one round trip that gains something. False: there is none left. */
function improve(payments: readonly Payment[], held: number[]): boolean {
  const steps: Step[] = [];
  held.forEach((amount, month) => {
    const take = (sign: 1 | -1) => (moved: number) => {
      held[month] = (held[month] ?? 0) + sign * moved;
    };
    steps.push({ from: month, to: month + 1, gain: 0, room: Infinity, take: take(1) });
    if (amount > 0) {
      steps.push({ from: month + 1, to: month, gain: 0, room: amount, take: take(-1) });
    }
  });
  for (const p of payments) {
    const { from, to, gain } = p;
    if (p.amount < p.most) {
      steps.push({ from, to, gain, room: p.most - p.amount, take: (n) => void (p.amount += n) });
    }
    if (p.amount > p.least) {
      steps.push({
        from: to,
        to: from,
        gain: -gain,
        room: p.amount - p.least,
        take: (n) => void (p.amount -= n),
      });
    }
  }

  // Bellman-Ford over the months: a gain that still grows after a full round is in a cycle.
  const nodes = PLAN_MONTHS + 1;
  const best = Array.from({ length: nodes }, () => 0);
  const via: (Step | undefined)[] = Array.from({ length: nodes }, () => undefined);
  let changed: number | null = null;
  for (let round = 0; round < nodes; round += 1) {
    changed = null;
    for (const step of steps) {
      const gain = (best[step.from] ?? 0) + step.gain;
      if (gain > (best[step.to] ?? 0)) {
        best[step.to] = gain;
        via[step.to] = step;
        changed = step.to;
      }
    }
    if (changed === null) return false;
  }
  let node = changed ?? 0;
  for (let i = 0; i < nodes; i += 1) node = via[node]?.from ?? node;
  const cycle: Step[] = [];
  let at = node;
  do {
    const step = via[at];
    if (step === undefined) return false;
    cycle.push(step);
    at = step.from;
  } while (at !== node);
  const amount = Math.min(...cycle.map((s) => s.room));
  for (const step of cycle) step.take(amount);
  return true;
}

/** More than this many tries only happens with a long list of savers and little money. */
const MAX_TRIES = 400;

/**
 * The best payments of all. A saver that wants a payment every month is either opened and paid
 * each month, or left alone, so both are tried where it matters (branch and bound).
 */
function search(
  pots: readonly Pot[],
  arriving: readonly number[],
  fixed: readonly Pot[],
): Found | null {
  let best: Found | null = null;
  let tries = 0;
  const visit = (open: ReadonlySet<Pot>, closed: ReadonlySet<Pot>): void => {
    if (tries >= MAX_TRIES) return;
    tries += 1;
    const usable = pots.filter((p) => !closed.has(p));
    const found = bestPayments(usable, arriving, open);
    // Without the undecided minimums it is at least as good as any plan below it.
    if (found === null || (best !== null && found.gained <= best.gained)) return;
    const broken = usable.find((pot) => {
      if (open.has(pot) || pot.saver.monthlyMin === 0) return false;
      const own = found.payments.filter((p) => p.pot === pot);
      return own.some((p) => p.amount > 0) && own.some((p) => p.amount < pot.saver.monthlyMin);
    });
    if (broken === undefined) {
      best = found;
      return;
    }
    visit(new Set([...open, broken]), closed);
    visit(open, new Set([...closed, broken]));
  };
  visit(new Set(fixed), new Set());
  return best;
}

/** The plan from the month of `today` on. */
export function planSavers(
  money: SaverMoney,
  savers: readonly RegularSaver[],
  today: string,
): SaverPlan {
  const thisMonth = today.slice(0, 7);
  const tax = savingsTaxRate(money.taxBand, `${addMonths(thisMonth, PLAN_MONTHS)}-01`);
  const kept = (rate: number, taxFree = false) => rate * (taxFree ? WHOLE : WHOLE - tax);
  const easy = kept(hundredths(money.easyRate), money.easyTaxFree);
  const pots = savers.map((saver): Pot => {
    const { opened } = saver;
    const lasts =
      opened === null ? saver.termMonths : monthsBetween(thisMonth, opened.endsOn.slice(0, 7));
    return {
      saver,
      ended: opened !== null && opened.endsOn <= today,
      lasts,
      end: Math.min(PLAN_MONTHS, Math.max(0, lasts)),
      gain: kept(hundredths(saver.rate)) - easy,
      first: opened?.paidMonth === thisMonth ? 1 : 0,
      fixed: opened !== null && saver.monthlyMin > 0,
    };
  });
  const live = pots.filter((p) => !p.ended);

  const arriving = Array.from({ length: PLAN_MONTHS }, (_, month) =>
    month === 0 ? money.available : money.monthly,
  );
  for (const { saver, lasts } of live) {
    // One that ends later this month is paid out for the next one.
    const month = Math.max(1, lasts);
    if (saver.opened !== null && month < PLAN_MONTHS) {
      arriving[month] = (arriving[month] ?? 0) + saver.opened.balance;
    }
  }

  // Not worth opening, but a payment that is due in an open one still has to be made.
  const useful = live.filter((p) => p.gain > 0 || p.fixed);
  const fixed = useful.filter((p) => p.fixed);
  const paid = search(useful, arriving, fixed);
  const found =
    paid ??
    search(
      useful.filter((p) => !p.fixed),
      arriving,
      [],
    );
  const payments = found?.payments ?? [];
  const held = found?.held ?? [];

  const interestOf = (sum: number) =>
    Number(divRound(BigInt(sum), BigInt(12 * WHOLE), 'halfAwayFromZero'));
  const afterTax = (sum: bigint) =>
    Number(divRound(sum, BigInt(12 * WHOLE * WHOLE), 'halfAwayFromZero'));
  const heldMonths = held.reduce((sum, amount) => sum + amount, 0);
  const easyMonths = payments.reduce((sum, p) => sum + p.amount * (p.to - p.from), heldMonths);
  const onEasy = BigInt(easyMonths) * BigInt(easy);
  const gained = payments.reduce((sum, p) => sum + BigInt(p.amount) * BigInt(p.gain), 0n);

  const results = pots.map((pot): SaverResult => {
    const own = payments.filter((p) => p.pot === pot);
    const paidIn = own.reduce((sum, p) => sum + p.amount, 0);
    const months = own.reduce((sum, p) => sum + p.amount * (p.to - p.from), 0);
    return {
      id: pot.saver.id,
      state: pot.ended ? 'ended' : paidIn > 0 ? 'used' : pot.gain <= 0 ? 'low' : 'unused',
      paidIn,
      interest: interestOf(months * hundredths(pot.saver.rate)),
      endMonth: addMonths(thisMonth, pot.lasts),
    };
  });

  return {
    months: held.map((left, i) => ({
      month: addMonths(thisMonth, i),
      payments: payments
        .filter((p) => p.from === i && p.amount > 0)
        .sort((a, b) => b.pot.gain - a.pot.gain)
        .map((p) => ({ id: p.pot.saver.id, amount: p.amount })),
      left,
    })),
    savers: results,
    interest: afterTax(onEasy + gained),
    easyInterest: afterTax(onEasy),
    taxable: {
      savers: results.reduce((sum, r) => sum + r.interest, 0),
      easy: money.easyTaxFree ? 0 : interestOf(heldMonths * hundredths(money.easyRate)),
    },
    roomNow: payments.filter((p) => p.from === 0).reduce((sum, p) => sum + p.most - p.amount, 0),
    short: paid === null,
  };
}
