import { expect, it } from 'vitest';
import {
  goalProgress,
  type AccountRecords,
  type AccountType,
  type CashFlowKind,
  type Goal,
} from '../src/index';

const TODAY = '2026-12-15';
const goal = (change: Partial<Goal> = {}): Goal => ({
  target: 15_800_00,
  date: '2029-12-15',
  growth: '0',
  ...change,
});
const value = (date: string, amount: number, withoutCash = false) => ({
  date,
  value: amount,
  withoutCash,
});
const flow = (date: string, kind: CashFlowKind, amount: number) => ({ date, kind, amount });
const progress = (
  type: AccountType,
  records: Partial<AccountRecords>,
  change: Partial<Goal> = {},
) => goalProgress(goal(change), type, { values: [], flows: [], orders: [], ...records }, TODAY);

it('counts the bonus of a Lifetime ISA, as in the example of docs/goals.md', () => {
  const values = [value(TODAY, 5_000_00), value('2024-01-01', 1_000_00)];
  const flows = [
    flow('2026-03-01', 'contribution', 2_880_00),
    // Only a part of the bonus is recorded, and it counts whole.
    flow('2026-04-20', 'government_bonus', 500_00),
  ];
  const found = progress('isa_lifetime', { values, flows });
  expect(found).toMatchObject({
    state: 'on_track',
    value: 5_000_00,
    needed: 300_00,
    own: 240_00,
    aboveLimit: false,
  });
  expect(found.pace).toBe(300_21);
  expect(found.expected).toBe(5_000_00 + 36 * 300_21);
  const withdrawn = [...flows, flow('2026-05-01', 'withdrawal', -1_200_00)];
  expect(progress('isa_lifetime', { values, flows: withdrawn }).pace).toBe(200_14);
});

it('warns above the yearly limit of a Lifetime ISA', () => {
  const values = [value(TODAY, 0)];
  // £4,000 and its bonus of £1,000 a year.
  expect(progress('isa_lifetime', { values }, { target: 14_999_76 })).toMatchObject({
    own: 333_33,
    aboveLimit: false,
  });
  expect(progress('isa_lifetime', { values }, { target: 15_001_00 })).toMatchObject({
    own: 333_36,
    aboveLimit: true,
  });
  expect(progress('isa_stocks', { values }, { target: 99_000_00 })).toMatchObject({
    own: null,
    aboveLimit: false,
  });
});

it('averages the payments of the last 12 months, and leaves transfers out', () => {
  const values = [value('2025-01-01', 1_000_00), value(TODAY, 5_000_00)];
  const flows = [
    flow('2025-12-15', 'contribution', 9_999_00),
    flow('2025-12-16', 'contribution', 1_200_00),
    flow('2026-02-01', 'employer_contribution', 600_00),
    flow('2026-02-01', 'tax_relief', 300_00),
    flow('2026-03-01', 'withdrawal', -300_00),
    flow('2026-04-01', 'transfer_in', 7_000_00),
    flow('2026-04-02', 'dividend', 50_00),
    flow('2026-12-16', 'contribution', 9_999_00),
  ];
  expect(progress('pension_personal', { values, flows })).toMatchObject({
    state: 'behind',
    pace: 150_10,
    needed: 300_00,
    own: null,
  });
});

it('averages over a shorter time when the account is newer, and not at all below 3 months', () => {
  const flows = [
    flow('2026-09-15', 'contribution', 5_000_00),
    flow('2026-10-01', 'contribution', 900_00),
  ];
  // 91 days since the first value, which already has the payment of its own day.
  expect(progress('isa_stocks', { values: [value('2026-09-15', 5_000_00)], flows })).toMatchObject({
    state: 'on_track',
    pace: 301_03,
  });
  expect(progress('isa_stocks', { values: [value('2026-09-16', 5_000_00)], flows })).toMatchObject({
    state: 'new',
    pace: null,
    expected: null,
    needed: 300_00,
  });
  expect(progress('isa_stocks', {})).toMatchObject({ state: 'new', value: 0, needed: 438_89 });
});

it('takes the change in value of savings with no payments, less transfers and interest', () => {
  const values = [
    value('2025-06-01', 3_000_00),
    value('2025-12-01', 4_000_00),
    value('2026-06-01', 8_000_00),
    value(TODAY, 5_200_00),
  ];
  for (const type of ['savings', 'current', 'isa_cash'] as const) {
    expect(progress(type, { values }).pace).toBe(100_07);
  }
  const flows = [flow('2026-07-01', 'transfer_out', -1_200_00), flow('2026-07-02', 'interest', 5)];
  expect(progress('savings', { values, flows }).pace).toBe(200_14);
  // All of the change is interest, or more than it.
  const pace = progress('savings', { values }, { growth: '20' }).pace ?? 0;
  expect(pace).toBeGreaterThan(30_00);
  expect(pace).toBeLessThan(34_00);
  const falling = [value('2025-12-15', 5_000_00), value(TODAY, 2_600_00)];
  expect(progress('savings', { values: falling })).toMatchObject({ expected: 0, state: 'behind' });
});

it('takes what was bought when only the investments of an account are known', () => {
  const values = [value('2025-01-01', 1_000_00, true), value(TODAY, 5_000_00, true)];
  const order = (date: string, side: 'buy' | 'sell', total: number) => ({
    date,
    side,
    total,
    fees: 0,
  });
  const orders = [
    order('2025-12-15', 'buy', 9_000_00),
    order('2026-02-01', 'buy', 3_000_00),
    order('2026-03-01', 'sell', 600_00),
  ];
  const flows = [flow('2026-02-01', 'transfer_in', 1_200_00)];
  expect(progress('isa_stocks', { values, orders, flows }).pace).toBe(100_07);
  // £120 of what was bought came from a dividend.
  const paid = [...flows, flow('2026-01-15', 'dividend', 120_00)];
  expect(progress('isa_stocks', { values, orders, flows: paid }).pace).toBe(90_06);
  // With the cash known, an order moves nothing in, and growth is no payment.
  const whole = [value('2025-01-01', 1_000_00), value(TODAY, 5_000_00)];
  expect(progress('isa_stocks', { values: whole, orders })).toMatchObject({
    pace: 0,
    expected: 5_000_00,
    state: 'behind',
  });
});

it('counts growth on what there is and on what is paid in', () => {
  const values = [value('2025-01-01', 10_000_00), value(TODAY, 10_000_00)];
  // 10% on £10,000 for a year is enough.
  const year = { date: '2027-12-15', growth: '10' };
  expect(progress('isa_stocks', { values }, { ...year, target: 11_000_00 })).toMatchObject({
    state: 'on_track',
    needed: 0,
    expected: 11_000_00,
  });
  // £100 at each month's end is worth £1,254.05 after a year at 10%.
  expect(progress('isa_stocks', { values }, { ...year, target: 12_254_05 }).needed).toBe(100_00);
});

it('never answers more than an amount can be', () => {
  const values = [value('2025-01-01', 9_000_000_000_000), value(TODAY, 9_000_000_000_000)];
  const far = { target: 9_999_999_999_999, date: '2090-01-01', growth: '20' };
  expect(progress('isa_stocks', { values }, far).expected).toBe(9_999_999_999_999);
});

it('counts whole months, and at least one', () => {
  const values = [value(TODAY, 0)];
  const needed = (date: string) => progress('general', { values }, { date, target: 600_00 }).needed;
  expect(needed(TODAY)).toBe(600_00);
  expect(needed('2027-01-14')).toBe(600_00);
  expect(needed('2027-02-14')).toBe(600_00);
  expect(needed('2027-02-15')).toBe(300_00);
  expect(needed('2027-12-15')).toBe(50_00);
});

it('knows when a goal is reached and when its day has passed', () => {
  const none = { expected: null, needed: null, own: null, aboveLimit: false };
  const values = [value(TODAY, 15_800_00)];
  expect(progress('savings', { values }, { date: '2026-01-01' })).toMatchObject({
    state: 'reached',
    ...none,
  });
  expect(progress('savings', { values }, { date: '2026-12-14', target: 15_800_01 })).toMatchObject({
    state: 'missed',
    ...none,
  });
});
