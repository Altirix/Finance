import { describe, expect, it } from 'vitest';
import {
  basicRateRelief,
  canTransfer,
  limitsOf,
  summarizeAllowances,
  taxYearEnd,
  taxYearName,
  taxYearOf,
  type AllowanceAccount,
  type AllowanceFlow,
  type TaxYearFacts,
} from '../src/index';

const account = (
  id: string,
  type: AllowanceAccount['type'],
  change: Partial<AllowanceAccount> = {},
): AllowanceAccount => ({ id, name: id, type, currency: 'GBP', flexible: false, ...change });

const ACCOUNTS = [
  account('shares', 'isa_stocks'),
  account('cash', 'isa_cash'),
  account('lifetime', 'isa_lifetime'),
  account('work', 'pension_workplace'),
  account('sipp', 'pension_personal'),
  account('general', 'general'),
];

/** Amounts in whole pounds, to read like the worked example they are. */
const flow = (
  accountId: string,
  kind: AllowanceFlow['kind'],
  pounds: number,
  date = '2026-10-01',
  counterpartAccountId: string | null = null,
): AllowanceFlow => ({ accountId, kind, date, amount: pounds * 100, counterpartAccountId });

const given = (pounds: number, change: Partial<TaxYearFacts> = {}): TaxYearFacts => ({
  pensionLimit: 'standard',
  taperedLimit: null,
  pensionTotal: pounds * 100,
  ...change,
});

const summary = (
  flows: AllowanceFlow[],
  facts: [number, TaxYearFacts][] = [],
  options: { year?: number; accounts?: AllowanceAccount[] } = {},
) => summarizeAllowances(options.year ?? 2026, options.accounts ?? ACCOUNTS, flows, new Map(facts));

describe('tax years', () => {
  it('start on 6 April', () => {
    expect(taxYearOf('2026-04-05')).toBe(2025);
    expect(taxYearOf('2026-04-06')).toBe(2026);
    expect(taxYearOf('2027-01-01')).toBe(2026);
    expect(taxYearEnd(2026)).toBe('2027-04-05');
    expect(taxYearName(2026)).toBe('2026-27');
    expect(taxYearName(2099)).toBe('2099-00');
  });

  it('use the last known limits for a year that is not in the table', () => {
    expect(limitsOf(2026).known).toBe(true);
    expect(limitsOf(2027)).toEqual({ limits: limitsOf(2026).limits, known: false });
    expect(limitsOf(2022).limits.pension).toBe(4_000_000);
  });
});

describe('ISAs', () => {
  it('counts a Lifetime ISA payment towards both limits and leaves the bonus out', () => {
    const { isa, lifetime } = summary([
      flow('shares', 'contribution', 9_000),
      flow('shares', 'dividend', 50),
      flow('cash', 'contribution', 1_500),
      flow('lifetime', 'contribution', 3_000),
      flow('lifetime', 'government_bonus', 500),
      flow('general', 'contribution', 7_000),
      flow('shares', 'contribution', 20_000, '2026-04-05'),
    ]);
    expect(isa).toMatchObject({ used: 1_350_000, left: 650_000 });
    expect(lifetime).toEqual({
      limit: 400_000,
      used: 300_000,
      left: 100_000,
      bonusReceived: 50_000,
      bonusDue: 75_000,
    });
  });

  it('holds the Lifetime ISA down to what is left of the total', () => {
    const { lifetime } = summary([
      flow('shares', 'contribution', 18_500),
      flow('lifetime', 'contribution', 1_000),
    ]);
    expect(lifetime?.left).toBe(50_000);
  });

  it('leaves transfers out, but a move into a Lifetime ISA uses its limit', () => {
    const { isa, lifetime } = summary([
      flow('cash', 'transfer_in', 8_000),
      flow('cash', 'transfer_out', -2_000),
      flow('lifetime', 'transfer_in', 2_000, '2026-10-02', 'cash'),
    ]);
    expect(isa.used).toBe(0);
    expect(lifetime).toMatchObject({ used: 200_000, left: 200_000 });
  });

  it('gives room back for a withdrawal from a flexible ISA only', () => {
    const flows = [
      flow('shares', 'contribution', 5_000),
      flow('shares', 'withdrawal', -8_000),
      flow('shares', 'contribution', 4_000),
    ];
    expect(summary(flows).isa.used).toBe(900_000);
    const accounts = [account('shares', 'isa_stocks', { flexible: true })];
    expect(summary(flows, [], { accounts }).isa.used).toBe(100_000);
    expect(summary(flows.slice(0, 2), [], { accounts }).isa.used).toBe(0);
  });

  it('shows more used than the limit, and nothing left', () => {
    const { isa } = summary([flow('shares', 'contribution', 21_000)]);
    expect(isa).toMatchObject({ used: 2_100_000, left: 0 });
  });

  it('has no Lifetime ISA part without one, and says what is not counted', () => {
    const accounts = [account('dollars', 'isa_stocks', { currency: 'USD' })];
    const result = summary([flow('dollars', 'contribution', 5)], [], { accounts });
    expect(result).toMatchObject({ lifetime: null, notCounted: 1, isa: { used: 0 } });
  });
});

describe('pensions', () => {
  const paid = [
    flow('work', 'contribution', 8_000),
    flow('work', 'employer_contribution', 10_000),
    flow('work', 'tax_relief', 2_000),
    flow('work', 'transfer_in', 90_000),
    flow('sipp', 'contribution', 4_000),
    flow('sipp', 'tax_relief', 1_000),
  ];

  it('counts your payments, your employer and tax relief over all pensions', () => {
    expect(summary(paid).pension).toMatchObject({
      limit: 6_000_000,
      used: 2_500_000,
      left: 3_500_000,
      own: 1_200_000,
      employer: 1_000_000,
      relief: 300_000,
      leftWithCarried: 3_500_000,
    });
  });

  it('adds what is left of the three years before, once their totals are given', () => {
    const { pension } = summary(paid, [
      [2022, given(0)],
      [2023, given(20_000)],
      [2024, given(60_000)],
    ]);
    expect(pension.carried.map((c) => [c.year, c.unused])).toEqual([
      [2023, 4_000_000],
      [2024, 0],
      [2025, 0],
    ]);
    expect(pension.leftWithCarried).toBe(7_500_000);
  });

  it('uses this year first, then the oldest year', () => {
    const { pension } = summary(
      [flow('sipp', 'contribution', 75_000)],
      [
        [2023, given(50_000)],
        [2024, given(50_000)],
        [2025, given(50_000)],
      ],
    );
    expect(pension.left).toBe(0);
    expect(pension.carried.map((c) => c.unused)).toEqual([0, 500_000, 1_000_000]);
    expect(pension.leftWithCarried).toBe(1_500_000);
  });

  it('knows an earlier year over its limit already used the years before it', () => {
    const { pension } = summary(
      [],
      [
        // 2022-23 had £40,000: £10,000 of it is left, which 2025-26 takes first.
        [2022, given(30_000)],
        [2023, given(55_000)],
        [2024, given(60_000)],
        [2025, given(72_000)],
      ],
    );
    expect(pension.carried.map((c) => c.unused)).toEqual([300_000, 0, 0]);
  });

  it('uses the lower limits, and carries nothing after drawing from a pension', () => {
    const earlier: [number, TaxYearFacts] = [2025, given(10_000)];
    const limited = (facts: Partial<TaxYearFacts>) =>
      summary(paid, [earlier, [2026, { ...given(0), pensionTotal: null, ...facts }]]).pension;
    expect(limited({ pensionLimit: 'tapered', taperedLimit: 3_000_000 })).toMatchObject({
      left: 500_000,
      leftWithCarried: 5_500_000,
    });
    expect(limited({ pensionLimit: 'drawn' })).toMatchObject({
      limit: 1_000_000,
      left: 0,
      leftWithCarried: 0,
    });
  });

  it('works out the tax relief added to money from taxed pay', () => {
    expect(basicRateRelief(8_000)).toBe(2_000);
    expect(basicRateRelief(3_333)).toBe(833);
  });
});

it('transfers stay inside ISAs, inside pensions, or outside both', () => {
  expect(canTransfer('isa_cash', 'isa_lifetime')).toBe(true);
  expect(canTransfer('pension_workplace', 'pension_personal')).toBe(true);
  expect(canTransfer('general', 'crypto')).toBe(true);
  expect(canTransfer('current', 'isa_stocks')).toBe(false);
  expect(canTransfer('pension_personal', 'general')).toBe(false);
});
