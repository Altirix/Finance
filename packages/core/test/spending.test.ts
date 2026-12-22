import { describe, expect, it } from 'vitest';
import {
  SPENDING_CATEGORIES,
  sortPayments,
  spendingCategoryLabel,
  summarizeSpending,
  type BankPayment,
} from '../src/index';

let made = 0;
const paid = (amount: number, more: Partial<BankPayment> = {}): BankPayment => ({
  id: `p${(made += 1)}`,
  accountId: 'everyday',
  date: '2026-12-04',
  amount,
  payee: 'Sample Shop',
  detail: null,
  chosen: null,
  bankCategory: null,
  ...more,
});
const sorted = (p: BankPayment, rules: Parameters<typeof sortPayments>[1] = []) => {
  const [first] = sortPayments([p], rules);
  return [first?.category, first?.sortedBy];
};

describe('the category of a payment', () => {
  const rules = [
    { text: 'sample', category: 'shopping' },
    { text: 'SAMPLE  shop', category: 'groceries' },
  ] as const;

  it('is what the person picked, then the longest rule, then what the bank says', () => {
    expect(sorted(paid(-1, { chosen: 'giving', bankCategory: 'bills' }), rules)).toEqual([
      'giving',
      'you',
    ]);
    expect(sorted(paid(-1, { bankCategory: 'bills' }), rules)).toEqual(['groceries', 'rule']);
    expect(sorted(paid(-1, { payee: 'Sample Cafe' }), rules)).toEqual(['shopping', 'rule']);
    expect(sorted(paid(-1, { payee: 'Card 1', detail: 'at a sample shop' }), rules)).toEqual([
      'groceries',
      'rule',
    ]);
    expect(sorted(paid(-1, { payee: 'Other', bankCategory: 'bills' }), rules)).toEqual([
      'bills',
      'bank',
    ]);
  });

  it('is income for money that comes in, and unknown for the rest', () => {
    expect(sorted(paid(5))).toEqual(['income', null]);
    expect(sorted(paid(-5))).toEqual([null, null]);
  });

  it('is a transfer when the same amount moved between two accounts', () => {
    const out = paid(-500, { date: '2026-12-04' });
    const late = paid(500, { accountId: 'savings', date: '2026-12-07' });
    const near = paid(500, { accountId: 'savings', date: '2026-12-03' });
    const tooLate = paid(500, { accountId: 'other', date: '2026-12-08' });
    const same = paid(500);
    const other = paid(501, { accountId: 'savings' });
    const result = sortPayments([out, late, near, tooLate, same, other], []);
    expect(result.map((p) => p.sortedBy)).toEqual(['pair', null, 'pair', null, null, null]);
    expect(result[0]?.category).toBe('transfer');
    // One arrival is the other side of one payment only.
    const twice = sortPayments([out, paid(-500), late], []);
    expect(twice.map((p) => p.sortedBy)).toEqual(['pair', null, 'pair']);
  });
});

it('adds up a month without income and transfers, and takes refunds off', () => {
  const payments = sortPayments(
    [
      paid(-3_000, { bankCategory: 'shopping' }),
      paid(1_000, { bankCategory: 'shopping' }),
      paid(-2_500, { bankCategory: 'groceries' }),
      paid(-40),
      paid(-9_000, { bankCategory: 'transfer' }),
      paid(100_000),
    ],
    [],
  );
  expect(summarizeSpending(payments)).toEqual({
    spent: 4_540,
    income: 100_000,
    categories: [
      { category: 'groceries', amount: 2_500, count: 1 },
      { category: 'shopping', amount: 2_000, count: 2 },
      { category: null, amount: 40, count: 1 },
    ],
  });
});

it('names every category', () => {
  expect(new Set(SPENDING_CATEGORIES.map(spendingCategoryLabel)).size).toBe(
    SPENDING_CATEGORIES.length,
  );
  expect(spendingCategoryLabel(null)).toBe('Not sorted');
});
