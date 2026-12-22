import { describe, expect, it } from 'vitest';
import {
  forecastFeeShare,
  growthAfterFees,
  hasFundCharge,
  publishedFee,
  summarizeFees,
  type FeeAccount,
  type FeeHolding,
} from '../src/index';

const account = (change: Partial<FeeAccount> = {}): FeeAccount => ({
  id: 'a',
  name: 'Sample',
  institution: 'ajbell',
  type: 'isa_stocks',
  currency: 'GBP',
  latest: { amount: 10_000_00 },
  holdings: [],
  fee: null,
  charged: 0,
  dealing: 0,
  ...change,
});
const held = (change: Partial<FeeHolding> = {}): FeeHolding => ({
  instrumentId: 'f',
  name: 'Sample fund',
  kind: 'fund',
  value: 10_000_00,
  charge: '0.22',
  ...change,
});
const platformOf = (change: Partial<FeeAccount>) =>
  summarizeFees([account(change)]).accounts[0]?.platform;

it('works out the example of docs/fees.md', () => {
  const fees = summarizeFees([
    account({
      latest: { amount: 40_000_00 },
      holdings: [
        held(),
        held({ instrumentId: 'e', name: 'ETF', kind: 'etf', value: 30_000_00, charge: '0.1' }),
      ],
      charged: 12_00,
      dealing: 5_00,
    }),
  ]);
  expect(fees).toEqual({
    accounts: [
      {
        id: 'a',
        name: 'Sample',
        type: 'isa_stocks',
        value: 40_000_00,
        platform: 67_00,
        source: 'published',
        funds: 52_00,
      },
    ],
    funds: [
      { instrumentId: 'e', name: 'ETF', value: 30_000_00, charge: '0.1', cost: 30_00 },
      { instrumentId: 'f', name: 'Sample fund', value: 10_000_00, charge: '0.22', cost: 22_00 },
    ],
    platform: 67_00,
    fundCharges: 52_00,
    total: 119_00,
    value: 40_000_00,
    charged: 12_00,
    dealing: 5_00,
    notCounted: 0,
  });
});

describe('the fee of a platform', () => {
  it('goes down in steps for funds, and counts all as funds without a list', () => {
    expect(platformOf({ latest: { amount: 250_000_00 } })).toBe(625_00);
    expect(platformOf({ latest: { amount: 300_000_00 } })).toBe(675_00);
    expect(platformOf({ latest: { amount: 900_000_00 } })).toBe(875_00);
    const hl = { institution: 'hargreaveslansdown' };
    expect(platformOf({ ...hl, latest: { amount: 3_000_000_00 } })).toBe(3_750_00);
  });

  it('has a limit for shares that depends on the account, and none on cash', () => {
    const shares = { holdings: [held({ kind: 'share', value: 90_000_00, charge: null })] };
    const latest = { amount: 95_000_00 };
    expect(platformOf({ ...shares, latest })).toBe(42_00);
    expect(platformOf({ ...shares, latest, type: 'pension_personal' })).toBe(120_00);
    expect(platformOf({ ...shares, latest, institution: 'hargreaveslansdown' })).toBe(150_00);
    expect(platformOf({ holdings: [held({ kind: 'share', value: 1_000_00 })], latest })).toBe(2_50);
    expect(platformOf({ holdings: [held({ kind: 'share', value: null })], latest })).toBe(0);
  });

  it('is nothing, or not known, elsewhere', () => {
    expect(platformOf({ institution: 'trading212' })).toBe(0);
    expect(platformOf({ institution: 'investengine' })).toBe(0);
    expect(platformOf({ institution: 'other', type: 'crypto' })).toBe(0);
    expect(platformOf({ institution: 'other' })).toBeNull();
    expect(publishedFee('hargreaveslansdown', 'isa_lifetime')).toBeNull();
  });

  it('is what the person typed in first', () => {
    const typed = (rate: string, most: number | null, fixed: number) =>
      platformOf({ fee: { rate, most, fixed } });
    expect(typed('0.45', null, 0)).toBe(45_00);
    expect(typed('0.45', 30_00, 0)).toBe(30_00);
    expect(typed('0.45', 30_00, 48_00)).toBe(78_00);
    expect(typed('0', null, 59_88)).toBe(59_88);
    const fee = { rate: '0', most: null, fixed: 0 };
    expect(summarizeFees([account({ fee })]).accounts[0]?.source).toBe('typed');
  });
});

it('adds up a fund over accounts, and keeps an unknown charge apart', () => {
  const fees = summarizeFees([
    account({ id: 'x', institution: 'other', holdings: [held({ charge: null })] }),
    account({
      id: 'a',
      institution: 'trading212',
      holdings: [
        held({ instrumentId: 'g', name: 'Known', value: 1_000_00 }),
        held({ instrumentId: 's', kind: 'share' }),
        held({ instrumentId: 'n', value: null }),
      ],
    }),
    account({
      id: 'b',
      holdings: [held({ charge: null }), held({ instrumentId: 'g', name: 'Known' })],
    }),
  ]);
  expect(fees.accounts.map((a) => [a.id, a.platform, a.source, a.funds])).toEqual([
    ['b', 50_00, 'published', 22_00],
    ['a', 0, 'published', 2_20],
    ['x', null, null, 0],
  ]);
  expect(fees.funds).toEqual([
    { instrumentId: 'g', name: 'Known', value: 11_000_00, charge: '0.22', cost: 24_20 },
    { instrumentId: 'f', name: 'Sample fund', value: 20_000_00, charge: null, cost: null },
  ]);
  expect(fees.total).toBe(74_20);
  expect(
    ['etf', 'fund', 'share', 'bond', 'crypto', 'other'].map((k) => hasFundCharge(k as never)),
  ).toEqual([true, true, false, false, false, false]);
});

it('leaves out a home and a debt', () => {
  const fees = summarizeFees([account({ type: 'home' }), account({ type: 'mortgage' })]);
  expect(fees).toMatchObject({ accounts: [], notCounted: 0 });
});

it('leaves out cash, empty accounts and other currencies', () => {
  const fees = summarizeFees([
    account({ type: 'savings' }),
    account({ type: 'current' }),
    account({ type: 'isa_cash' }),
    account({ latest: null }),
    account({ latest: { amount: 0 } }),
    account({ currency: 'USD', charged: 5 }),
  ]);
  expect(fees).toMatchObject({ accounts: [], total: 0, value: 0, charged: 0, notCounted: 1 });
});

it('takes the fees of the money that moves off the growth', () => {
  const { accounts } = summarizeFees([
    account({ holdings: [held()], latest: { amount: 10_000_00 } }),
    account({ institution: 'other', type: 'crypto', latest: { amount: 90_000_00 } }),
  ]);
  const plan = { countSavings: true, countCrypto: false };
  expect(forecastFeeShare(accounts, plan)).toBeCloseTo(0.0047, 10);
  expect(forecastFeeShare(accounts, { ...plan, countCrypto: true })).toBeCloseTo(0.00047, 10);
  expect(forecastFeeShare([], plan)).toBe(0);
  const unknown = summarizeFees([account({ institution: 'other' })]).accounts;
  expect(forecastFeeShare(unknown, plan)).toBe(0);
  expect(Number(growthAfterFees('4', 0))).toBe(4);
  expect(Number(growthAfterFees('4', 0.005))).toBe(3.48);
  expect(Number(growthAfterFees('0', 0.01))).toBe(-1);
});
