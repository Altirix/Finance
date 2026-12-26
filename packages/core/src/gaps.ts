import type { HistoryGap } from './api/index';
import { addDays } from './dates';
import { decimalToScaled, scaledToDecimal } from './decimal';
import type { InstitutionId } from './accounts';
import { ownEntry } from './lookup';

/*
 * Where the history of an account falls short: units that came from nowhere, a cost that nothing
 * explains, purchases with no money paid in before them. docs/connections.md, "Missing history",
 * has the rules.
 */

interface Files {
  /** They tell what was paid in. */
  payments: boolean;
  /** They are enough to keep an account from. Others only fill in what a connection leaves out. */
  alone: boolean;
}

/** The providers whose files Finance reads. */
const FILES: Partial<Record<InstitutionId, Files>> = {
  ajbell: { payments: true, alone: true },
  investengine: { payments: false, alone: true },
  freetrade: { payments: true, alone: true },
  // Money can arrive there under names that Finance does not know.
  robinhood: { payments: false, alone: false },
};

/** True when Finance can read the files that this provider gives. */
export const givesFiles = (institution: string): boolean =>
  ownEntry(FILES, institution) !== undefined;

/** True when an account can be kept from the files of this provider, without a connection. */
export const filesAreEnough = (institution: string): boolean =>
  ownEntry<Files>(FILES, institution)?.alone === true;

export interface GapFacts {
  institution: string;
  /** What is held now, as the provider says. Null: it is worked out from the orders themselves. */
  held: ReadonlyMap<string, string> | null;
  /** What is held with a cost that is not known. */
  withoutCost: readonly string[];
  /** Units bought (above zero) or sold, and those of splits and mergers, up to the day of `held`. */
  units: readonly { instrumentId: string; date: string; quantity: string }[];
  /** The day of the first purchase, and of the first money paid in. */
  firstBuy: string | null;
  firstPaid: string | null;
}

/** A provider's rounding, not a missing order: a thousandth of what there is. */
const isRounding = (rest: bigint, whole: bigint) => (rest < 0n ? -rest : rest) * 1000n <= whole;
/** A payment can be booked this many days after the purchase that it pays for. */
const BOOKED_LATE_DAYS = 7;

type Units = Omit<HistoryGap['units'][number], 'name'> & { instrumentId: string };

/** What is missing of one holding. Purchases and sales can both be. */
function unitsMissing(
  instrumentId: string,
  held: bigint | null,
  moves: GapFacts['units'],
): Units[] {
  const days = new Map<string, bigint>();
  for (const { date, quantity } of moves) {
    days.set(date, (days.get(date) ?? 0n) + decimalToScaled(quantity));
  }
  let now = 0n;
  let least = 0n;
  let most = held ?? 0n;
  let before: string | null = null;
  for (const [date, change] of [...days].sort(([a], [b]) => (a < b ? -1 : 1))) {
    now += change;
    if (now < least) least = now;
    if (now > most) most = now;
    // More went out than there was, so it came in before this day.
    if (before === null && now < 0n) before = date;
  }
  const whole = most - least;
  const short = -least;
  const bought = held !== null && held - now > short ? held - now : short;
  const sold = held === null ? 0n : now + bought - held;
  const missing = (side: 'buy' | 'sell', quantity: bigint, day: string | null): Units[] =>
    isRounding(quantity, whole)
      ? []
      : [{ instrumentId, side, quantity: scaledToDecimal(quantity), before: day }];
  return [
    ...missing('buy', bought, bought === short ? before : null),
    ...missing('sell', sold, null),
  ];
}

export interface FoundGap {
  units: Units[];
  /** The holdings whose cost nothing explains. */
  costs: string[];
  payments: HistoryGap['payments'];
}

/** Null when nothing is missing, or when the provider gives no files that could fill it in. */
export function findGap(facts: GapFacts): FoundGap | null {
  const { institution, held, withoutCost, firstBuy, firstPaid } = facts;
  const files = ownEntry<Files>(FILES, institution);
  if (files === undefined) return null;
  const units = [
    ...new Set([...(held?.keys() ?? []), ...facts.units.map((u) => u.instrumentId)]),
  ].flatMap((id) =>
    unitsMissing(
      id,
      held === null ? null : decimalToScaled(held.get(id) ?? '0'),
      facts.units.filter((u) => u.instrumentId === id),
    ),
  );
  const unpaid =
    files.payments &&
    firstBuy !== null &&
    (firstPaid === null || firstPaid > addDays(firstBuy, BOOKED_LATE_DAYS));
  const payments = unpaid ? { before: firstPaid } : null;
  return units.length === 0 && withoutCost.length === 0 && payments === null
    ? null
    : { units, costs: [...withoutCost], payments };
}
