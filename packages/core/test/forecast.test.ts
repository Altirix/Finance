import { describe, expect, it } from 'vitest';
import {
  ACCOUNT_TYPES,
  ageInMonths,
  forecast,
  ForecastInput,
  potOf,
  potsOf,
  statePensionAgeOf,
  type ForecastPlan,
  type PotAmounts,
} from '../src/index';

const TODAY = '2026-12-15';
const NONE: PotAmounts = { cash: 0, open: 0, lifetime: 0, pension: 0 };

/** Exactly 50 today, already stopped, and nothing grows: sums that can be done by hand. */
const FLAT: ForecastPlan = {
  bornOn: '1976-12-15',
  stopAge: 50,
  untilAge: 60,
  spending: 12_000_00,
  pensionMonthly: 0,
  otherMonthly: 0,
  statePension: 0,
  statePensionAge: 67,
  pensionAge: 57,
  growth: '0',
  swing: '0',
  countSavings: true,
  countCrypto: false,
};

/** Ten futures are enough when all are the same. */
const run = (plan: Partial<ForecastPlan>, pots: Partial<PotAmounts>, runs = 10) => {
  const found = forecast({ ...FLAT, ...plan }, { ...NONE, ...pots }, TODAY, runs);
  if (found === null) throw new Error('no forecast');
  return found;
};

describe('ages', () => {
  it('counts whole months, and a birthday on its day', () => {
    expect(ageInMonths('1976-12-15', '2026-12-15')).toBe(600);
    expect(ageInMonths('1976-12-16', '2026-12-15')).toBe(599);
    expect(ageInMonths('1977-01-15', '2026-12-15')).toBe(599);
  });

  it('knows the State Pension age by date of birth', () => {
    expect(statePensionAgeOf('1960-04-05')).toBe(66);
    expect(statePensionAgeOf('1960-04-06')).toBe(67);
    expect(statePensionAgeOf('1977-04-05')).toBe(67);
    expect(statePensionAgeOf('1977-04-06')).toBe(68);
  });
});

describe('pots', () => {
  const plan = { countSavings: true, countCrypto: true };

  it('puts every kind of account in its pot', () => {
    const pots = ACCOUNT_TYPES.map((type) => [type, potOf({ type, currency: 'GBP' }, plan)]);
    expect(Object.fromEntries(pots)).toEqual({
      isa_stocks: 'open',
      isa_cash: 'cash',
      isa_lifetime: 'lifetime',
      pension_workplace: 'pension',
      pension_personal: 'pension',
      general: 'open',
      crypto: 'open',
      savings: 'cash',
      current: null,
      home: null,
      other_owned: null,
      mortgage: null,
      loan: null,
      student_loan: null,
      credit_card: null,
      other_debt: null,
    });
  });

  it('leaves out what the plan says, and other currencies', () => {
    const none = { countSavings: false, countCrypto: false };
    expect(potOf({ type: 'savings', currency: 'GBP' }, none)).toBeNull();
    expect(potOf({ type: 'crypto', currency: 'GBP' }, none)).toBeNull();
    expect(potOf({ type: 'isa_stocks', currency: 'USD' }, plan)).toBeNull();
  });

  it('adds up the latest values, and no debt', () => {
    const account = (type: 'general' | 'isa_stocks' | 'savings', amount: number | null) => ({
      type,
      currency: 'GBP',
      latest: amount === null ? null : { amount },
    });
    expect(
      potsOf(
        [
          account('general', 100),
          account('isa_stocks', 20),
          account('general', -50),
          account('general', null),
          account('savings', 7),
        ],
        plan,
      ),
    ).toEqual({ ...NONE, open: 120, cash: 7 });
  });
});

describe('a forecast without ups and downs', () => {
  it('lasts exactly as long as the money does', () => {
    const enough = run({}, { open: 120_000_00 });
    expect(enough).toMatchObject({ lasts: 1, locked: 0, shortAge: null, earliestStop: 50 });
    expect(enough.mostSpending).toBe(12_000_00);
    expect(enough.years).toHaveLength(11);
    expect(enough.years[1]).toEqual({
      date: '2027-12-15',
      age: 51,
      low: 108_000_00,
      middle: 108_000_00,
      high: 108_000_00,
      usual: [108_000_00, 108_000_00],
    });
    expect(enough.years[10]).toMatchObject({ age: 60, middle: 0 });

    const short = run({ untilAge: 61 }, { open: 120_000_00 });
    expect(short).toMatchObject({ lasts: 0, locked: 0, shortAge: 60 });
    // 120,000 over 11 years is 10,909.
    expect(short.mostSpending).toBe(10_900_00);
    // Nothing is paid in, so stopping a year later is what helps.
    expect(short.earliestStop).toBe(51);
  });

  it('pays in until work stops, then takes out', () => {
    const plan = { stopAge: 55, pensionMonthly: 100_00, otherMonthly: 200_00, pensionAge: 55 };
    const found = run(plan, { cash: 5_000_00, open: 10_000_00 });
    expect(found.atStop).toMatchObject({ low: 33_000_00, middle: 33_000_00, high: 33_000_00 });
    expect(found.potsAtStop).toEqual({
      cash: 5_000_00,
      open: 22_000_00,
      lifetime: 0,
      pension: 6_000_00,
    });
    // 33,000 pays for two years and nine months.
    expect(found.shortAge).toBe(57);
  });

  it('stops work on the birthday, also halfway through a year of the chart', () => {
    const plan = { bornOn: '1976-06-15', stopAge: 51, otherMonthly: 100_00 };
    // Six months short of 51.
    expect(run(plan, {}).atStop.middle).toBe(600_00);
  });

  it('grows investments by the yearly rate, and cash not at all', () => {
    const found = run(
      { growth: '4', spending: 0, stopAge: 59 },
      { cash: 1_000_00, open: 100_00, lifetime: 100_00, pension: 100_00 },
    );
    expect(found.years[1]?.middle).toBe(1_000_00 + 3 * 104_00);
    expect(found.years[2]?.middle).toBe(1_000_00 + 3 * 108_16);
  });

  it('spends what is open, and says when the rest is locked', () => {
    const pension = run({}, { open: 60_000_00, pension: 500_000_00 });
    // The money outside the pension is gone at 55; the pension opens at 57.
    expect(pension).toMatchObject({ lasts: 0, locked: 1, shortAge: 55 });
    // The pension is still there afterwards, less what is spent from 57 on.
    expect(pension.years[10]?.middle).toBe(464_000_00);
    expect(run({ pensionAge: 55 }, { open: 60_000_00, pension: 60_000_00 }).lasts).toBe(1);
    expect(run({ untilAge: 61 }, { open: 120_000_00, lifetime: 12_000_00 }).lasts).toBe(1);
    expect(run({ untilAge: 61 }, { open: 119_000_00, lifetime: 13_000_00 }).locked).toBe(1);
  });

  it('spends cash first, then investments, the Lifetime ISA and the pension', () => {
    const plan = { bornOn: '1966-12-15', stopAge: 61, untilAge: 65, growth: '100' };
    const each = 12_000_00;
    const found = run(plan, { cash: each, open: each, lifetime: each, pension: each });
    // The year of work doubles all but the cash. Cash then pays for the first year.
    expect(found.years[1]?.middle).toBe(7 * each);
    expect(found.years[2]?.middle).toBe(12 * each);
  });

  it('takes the State Pension off the spending, and saves none of it', () => {
    const plan = { statePension: 6_000_00, statePensionAge: 55 };
    const found = run(plan, { open: 90_000_00 });
    expect(found).toMatchObject({ lasts: 1, mostSpending: 12_000_00 });
    expect(found.years[10]?.middle).toBe(0);
    const more = run({ statePension: 20_000_00, statePensionAge: 50 }, { cash: 100_00 });
    expect(more.years[10]?.middle).toBe(100_00);
    expect(more.mostSpending).toBe(20_000_00);
  });

  it('has nothing to say past the last age, or when nothing can help', () => {
    expect(forecast({ ...FLAT, untilAge: 50 }, NONE, TODAY)).toBeNull();
    expect(run({}, {})).toMatchObject({ mostSpending: 0, earliestStop: null, shortAge: 50 });
  });
});

describe('a forecast with ups and downs', () => {
  const plan = { growth: '4', swing: '15', stopAge: 59, spending: 30_000_00 };
  const found = run(plan, { open: 100_000_00 }, 1000);

  it('spreads around the usual growth as much as the swing says', () => {
    const { low, middle, high, usual: band } = found.years[9]!;
    const usual = 100_000_00 * 1.04 ** 9;
    // One in ten of a normal distribution is 1.2816 deviations out.
    const out = Math.exp(1.2816 * 0.15 * 3);
    expect(middle / usual).toBeCloseTo(1, 1);
    expect(high / (usual * out)).toBeCloseTo(1, 1);
    expect(low / (usual / out)).toBeCloseTo(1, 1);
    // Three in ten is 0.5244 deviations out.
    const near = Math.exp(0.5244 * 0.15 * 3);
    expect(band[1] / (usual * near)).toBeCloseTo(1, 1);
    expect(band[0] / (usual / near)).toBeCloseTo(1, 1);
  });

  it('gives the same answer each time', () => {
    expect(run(plan, { open: 100_000_00 }, 1000)).toEqual(found);
  });

  it('gives advice that holds, and no better one', () => {
    const long = { ...plan, stopAge: 52, untilAge: 85, otherMonthly: 1_000_00 };
    const pots = { open: 400_000_00 };
    const first = run(long, pots, 200);
    expect(first.lasts).toBeLessThan(0.9);
    expect(first.shortAge).not.toBeNull();
    const { mostSpending, earliestStop } = first;
    const lasts = (change: Partial<ForecastPlan>) => run({ ...long, ...change }, pots, 200).lasts;
    expect(lasts({ spending: mostSpending })).toBeGreaterThanOrEqual(0.9);
    expect(lasts({ spending: mostSpending + 100_00 })).toBeLessThan(0.9);
    expect(lasts({ stopAge: earliestStop! })).toBeGreaterThanOrEqual(0.9);
    expect(lasts({ stopAge: earliestStop! - 1 })).toBeLessThan(0.9);
  });
});

it('takes a plan only when work stops before its end', () => {
  expect(ForecastInput.safeParse(FLAT).success).toBe(true);
  expect(ForecastInput.safeParse({ ...FLAT, stopAge: 60 }).success).toBe(false);
});
