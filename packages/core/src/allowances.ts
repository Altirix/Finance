import { accountGroupOf, hasTaxableInterest, holdsMoney, type AccountType } from './accounts';
import type { CashFlowKind, EntryKind } from './ledger';

/*
 * The allowances of each tax year, and the sums for ISAs and pensions. A tax year runs from 6 April to 5 April and is named by the calendar
 * year it starts in: 2026 is 2026-27. Amounts are pence. docs/allowances.md explains the rules and
 * where they come from.
 */

export const taxYearOf = (day: string): number =>
  Number(day.slice(0, 4)) - (day.slice(5) < '04-06' ? 1 : 0);
export const taxYearStart = (year: number): string => `${year}-04-06`;
export const taxYearEnd = (year: number): string => `${year + 1}-04-05`;
/** "2026-27". */
export const taxYearName = (year: number): string =>
  `${year}-${String((year + 1) % 100).padStart(2, '0')}`;

export interface AllowanceLimits {
  /** For everything paid into ISAs, the Lifetime ISA included. */
  isa: number;
  lifetimeIsa: number;
  pension: number;
  /** The pension limit after taking taxable money from a pension (money purchase allowance). */
  pensionDrawn: number;
  /** The lowest a high income can make the pension limit. */
  pensionTaperedMin: number;
  /** Dividends outside ISAs and pensions that are free of tax. */
  dividends: number;
  /** Capital gains that are free of tax (the annual exempt amount). */
  gains: number;
}

/** Allowances are in pounds, so accounts in another currency are not counted. */
export const ALLOWANCE_CURRENCY = 'GBP';

const POUND = 100;

const FROM_2017: AllowanceLimits = {
  isa: 20_000 * POUND,
  lifetimeIsa: 4_000 * POUND,
  pension: 40_000 * POUND,
  pensionDrawn: 4_000 * POUND,
  pensionTaperedMin: 10_000 * POUND,
  dividends: 5_000 * POUND,
  gains: 11_300 * POUND,
};
const FROM_2018: AllowanceLimits = {
  ...FROM_2017,
  dividends: 2_000 * POUND,
  gains: 11_700 * POUND,
};
const FROM_2019: AllowanceLimits = { ...FROM_2018, gains: 12_000 * POUND };
const FROM_2020: AllowanceLimits = {
  ...FROM_2018,
  pensionTaperedMin: 4_000 * POUND,
  gains: 12_300 * POUND,
};
const FROM_2023: AllowanceLimits = {
  ...FROM_2017,
  pension: 60_000 * POUND,
  pensionDrawn: 10_000 * POUND,
  dividends: 1_000 * POUND,
  gains: 6_000 * POUND,
};
const FROM_2024: AllowanceLimits = {
  ...FROM_2023,
  dividends: 500 * POUND,
  gains: 3_000 * POUND,
};

/** The limits set for each tax year. Add a line when the next year's are published. */
const LIMITS: ReadonlyMap<number, AllowanceLimits> = new Map([
  [2017, FROM_2017],
  [2018, FROM_2018],
  [2019, FROM_2019],
  [2020, FROM_2020],
  [2021, FROM_2020],
  [2022, FROM_2020],
  [2023, FROM_2023],
  [2024, FROM_2024],
  [2025, FROM_2024],
  [2026, FROM_2024],
]);

export const FIRST_TAX_YEAR = Math.min(...LIMITS.keys());
const LAST_KNOWN_YEAR = Math.max(...LIMITS.keys());

/** A later year than the table uses the last known limits, and says so with `known: false`. */
export function limitsOf(year: number): { limits: AllowanceLimits; known: boolean } {
  const limits = LIMITS.get(Math.min(year, LAST_KNOWN_YEAR));
  if (limits === undefined) throw new RangeError(`No allowances before ${FIRST_TAX_YEAR}`);
  return { limits, known: year <= LAST_KNOWN_YEAR };
}

/**
 * What sets someone's pension limit for a year: the standard one, a lower one because of a high
 * income (they work the amount out), or the fixed low one after drawing taxable pension money.
 */
export const PENSION_LIMIT_KINDS = ['standard', 'tapered', 'drawn'] as const;
export type PensionLimitKind = (typeof PENSION_LIMIT_KINDS)[number];

/** What only the person knows about a tax year. */
export interface TaxYearFacts {
  pensionLimit: PensionLimitKind;
  /** The limit when `pensionLimit` is `tapered`, else null. */
  taperedLimit: number | null;
  /**
   * Everything paid into pensions in the year, from statements. Null: not given, so an earlier
   * year has nothing to carry forward.
   */
  pensionTotal: number | null;
}

const NO_FACTS: TaxYearFacts = {
  pensionLimit: 'standard',
  taperedLimit: null,
  pensionTotal: null,
};

function pensionLimitOf(year: number, facts: TaxYearFacts): number {
  const { limits } = limitsOf(year);
  if (facts.pensionLimit === 'drawn') return limits.pensionDrawn;
  if (facts.pensionLimit === 'tapered') return facts.taperedLimit ?? limits.pensionTaperedMin;
  return limits.pension;
}

/** Tax relief a pension provider claims on money paid from taxed pay: £25 on £100, so 20% of £125. */
export const basicRateRelief = (paid: number): number => Math.round(paid / 4);
/** The Lifetime ISA bonus on money paid in: 25%. */
export const lifetimeBonus = (paid: number): number => Math.round(paid / 4);

export interface AllowanceAccount {
  id: string;
  name: string;
  type: AccountType;
  currency: string;
  /** Money taken out of this ISA can go back in the same tax year without using allowance. */
  flexible: boolean;
}

export interface AllowanceFlow {
  accountId: string;
  kind: CashFlowKind;
  date: string;
  amount: number;
  /** The account at the other side of a transfer, when it is one of the accounts here. */
  counterpartAccountId: string | null;
}

/** `used` may be more than `limit`; `left` is never below zero. */
export interface Allowance {
  limit: number;
  used: number;
  left: number;
}

export const allowance = (limit: number, used: number): Allowance => ({
  limit,
  used,
  left: Math.max(0, limit - used),
});

export interface CarriedYear {
  year: number;
  /** Null: the person has not said what was paid in, so nothing is counted. */
  total: number | null;
  /** What this app has recorded for the year, to start from. */
  recorded: number;
  /** What is left of that year for the year shown. */
  unused: number;
}

export interface AllowanceSummary {
  year: number;
  /** False: the limits of this year are not in the app yet, so the last known ones are shown. */
  limitsKnown: boolean;
  /** ISAs and pensions in another currency, which are not counted. */
  notCounted: number;
  isa: Allowance & { accounts: { id: string; name: string; type: AccountType; used: number }[] };
  /** Null without a Lifetime ISA. Its `left` is also held down by what is left of the ISA total. */
  lifetime: (Allowance & { bonusReceived: number; bonusDue: number }) | null;
  pension: Allowance & {
    limitKind: PensionLimitKind;
    /** True when `used` is the total the person gave and not the sum of the payments here. */
    totalGiven: boolean;
    own: number;
    employer: number;
    relief: number;
    /** The three years before, oldest first, which is the order they are used in. */
    carried: CarriedYear[];
    /** What can still be paid in: what is left of this year, then of the years before. */
    leftWithCarried: number;
  };
}

const PENSION_KINDS: ReadonlySet<CashFlowKind> = new Set([
  'contribution',
  'employer_contribution',
  'tax_relief',
]);
const YEARS_CARRIED = 3;

const totalOf = (flows: readonly AllowanceFlow[]) => flows.reduce((sum, f) => sum + f.amount, 0);

/** Works out one tax year from every payment recorded and what the person said about each year. */
export function summarizeAllowances(
  year: number,
  accounts: readonly AllowanceAccount[],
  flows: readonly AllowanceFlow[],
  factsByYear: ReadonlyMap<number, TaxYearFacts>,
): AllowanceSummary {
  const { limits, known } = limitsOf(year);
  const inGroup = (group: 'isas' | 'pensions') =>
    accounts.filter((a) => accountGroupOf(a.type) === group);
  const counted = (account: AllowanceAccount) => account.currency === ALLOWANCE_CURRENCY;
  const isas = inGroup('isas').filter(counted);
  const pensionIds = new Set(
    inGroup('pensions')
      .filter(counted)
      .map((a) => a.id),
  );

  const inYear = flows.filter((f) => taxYearOf(f.date) === year);
  const isaAccounts = isas.map((account) => ({
    id: account.id,
    name: account.name,
    type: account.type,
    used: isaUsed(
      account,
      inYear.filter((f) => f.accountId === account.id),
    ),
  }));
  const isa = allowance(
    limits.isa,
    isaAccounts.reduce((sum, a) => sum + a.used, 0),
  );

  return {
    year,
    limitsKnown: known,
    notCounted: [...inGroup('isas'), ...inGroup('pensions')].filter((a) => !counted(a)).length,
    isa: { ...isa, accounts: isaAccounts },
    lifetime: lifetimeOf(isas, inYear, limits.lifetimeIsa, isa.left),
    pension: pensionOf(
      year,
      flows.filter((f) => pensionIds.has(f.accountId) && PENSION_KINDS.has(f.kind)),
      factsByYear,
    ),
  };
}

function isaUsed(account: AllowanceAccount, flows: readonly AllowanceFlow[]): number {
  const paid = totalOf(flows.filter((f) => f.kind === 'contribution'));
  if (!canBeFlexible(account.type) || !account.flexible) return Math.max(0, paid);
  // Money taken out counts first against this year's payments. What goes back in replaces money
  // of earlier years first, so only the net of the year uses allowance.
  return Math.max(0, paid + totalOf(flows.filter((f) => f.kind === 'withdrawal')));
}

/** A Lifetime ISA never lets money go back in without using allowance. */
export const canBeFlexible = (type: AccountType): boolean =>
  type === 'isa_stocks' || type === 'isa_cash';

function lifetimeOf(
  isas: readonly AllowanceAccount[],
  inYear: readonly AllowanceFlow[],
  limit: number,
  isaLeft: number,
): AllowanceSummary['lifetime'] {
  const typeOf = new Map(isas.map((a) => [a.id, a.type]));
  const mine = inYear.filter((f) => typeOf.get(f.accountId) === 'isa_lifetime');
  if (![...typeOf.values()].includes('isa_lifetime')) return null;
  const fromOtherIsa = (f: AllowanceFlow) => {
    const from = f.counterpartAccountId === null ? undefined : typeOf.get(f.counterpartAccountId);
    return f.kind === 'transfer_in' && from !== undefined && from !== 'isa_lifetime';
  };
  // A move from another kind of ISA uses this limit but not the ISA total a second time.
  const used = Math.max(
    0,
    totalOf(mine.filter((f) => f.kind === 'contribution' || fromOtherIsa(f))),
  );
  const own = allowance(limit, used);
  return {
    ...own,
    left: Math.min(own.left, isaLeft),
    bonusReceived: totalOf(mine.filter((f) => f.kind === 'government_bonus')),
    bonusDue: lifetimeBonus(Math.min(used, limit)),
  };
}

function pensionOf(
  year: number,
  flows: readonly AllowanceFlow[],
  factsByYear: ReadonlyMap<number, TaxYearFacts>,
): AllowanceSummary['pension'] {
  const factsOf = (y: number) => factsByYear.get(y) ?? NO_FACTS;
  const recorded = new Map<number, number>();
  for (const flow of flows) {
    const y = taxYearOf(flow.date);
    recorded.set(y, (recorded.get(y) ?? 0) + flow.amount);
  }
  const facts = factsOf(year);
  const used = Math.max(0, facts.pensionTotal ?? recorded.get(year) ?? 0);
  const own = allowance(pensionLimitOf(year, facts), used);
  const unused = unusedBefore(year, factsOf);
  // After drawing taxable money, earlier years cannot be added to the low limit.
  const canCarry = facts.pensionLimit !== 'drawn';
  if (canCarry) takeFrom(unused, year, used - own.limit);

  const carried = yearsBefore(year).map((y): CarriedYear => {
    const total = factsOf(y).pensionTotal;
    return {
      year: y,
      total,
      recorded: Math.max(0, recorded.get(y) ?? 0),
      unused: canCarry ? (unused.get(y) ?? 0) : 0,
    };
  });
  const paid = (kind: CashFlowKind) =>
    totalOf(flows.filter((f) => f.kind === kind && taxYearOf(f.date) === year));
  return {
    ...own,
    limitKind: facts.pensionLimit,
    totalGiven: facts.pensionTotal !== null,
    own: paid('contribution'),
    employer: paid('employer_contribution'),
    relief: paid('tax_relief'),
    carried,
    leftWithCarried: own.left + carried.reduce((sum, c) => sum + c.unused, 0),
  };
}

/** The three tax years before, oldest first, without those older than the limits table. */
const yearsBefore = (year: number): number[] =>
  Array.from({ length: YEARS_CARRIED }, (_, i) => year - YEARS_CARRIED + i).filter(
    (y) => y >= FIRST_TAX_YEAR,
  );

/**
 * What is left of each year before `year`. Years are taken in order, as one that went over its
 * limit already used up some of the years before it. A year without a given total has nothing left:
 * too little is safer here than too much.
 */
function unusedBefore(year: number, factsOf: (year: number) => TaxYearFacts): Map<number, number> {
  const unused = new Map<number, number>();
  for (let y = FIRST_TAX_YEAR; y < year; y++) {
    const facts = factsOf(y);
    if (facts.pensionTotal === null || facts.pensionLimit === 'drawn') continue;
    const spare = pensionLimitOf(y, facts) - facts.pensionTotal;
    unused.set(y, Math.max(0, spare));
    takeFrom(unused, y, -spare);
  }
  return unused;
}

/** Takes `excess` of `year` from the three years before it, the oldest first. */
function takeFrom(unused: Map<number, number>, year: number, excess: number): void {
  let open = Math.max(0, excess);
  for (const y of yearsBefore(year)) {
    const have = unused.get(y) ?? 0;
    const taken = Math.min(have, open);
    unused.set(y, have - taken);
    open -= taken;
  }
}

/** The kinds of entry that make sense for an account, the usual one first. */
export function paymentKindsOf(type: AccountType): readonly EntryKind[] {
  if (type === 'isa_lifetime') return ['contribution', 'government_bonus', 'withdrawal'];
  if (accountGroupOf(type) === 'pensions') {
    return ['contribution', 'employer_contribution', 'tax_relief', 'withdrawal'];
  }
  return hasTaxableInterest(type)
    ? ['contribution', 'withdrawal', 'interest']
    : ['contribution', 'withdrawal'];
}

/**
 * True when money can move between the two without leaving its tax wrapper. An ISA only transfers
 * to an ISA and a pension to a pension; from a bank to an ISA is a payment in.
 */
export function canTransfer(from: AccountType, to: AccountType): boolean {
  const wrapper = (type: AccountType) => {
    const group = accountGroupOf(type);
    return group === 'isas' || group === 'pensions' ? group : 'none';
  };
  return holdsMoney(from) && holdsMoney(to) && wrapper(from) === wrapper(to);
}
