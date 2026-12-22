import { describe, expect, it } from 'vitest';
import {
  ACCOUNT_TYPES,
  hasTaxableInterest,
  paymentKindsOf,
  summarizeInterest,
  type AccountType,
} from '../src/index';

const account = (id: string, type: AccountType, currency = 'GBP') => ({
  id,
  name: id,
  type,
  currency,
});
const ACCOUNTS = [
  account('savings', 'savings'),
  account('general', 'general'),
  account('isa', 'isa_cash'),
  account('sipp', 'pension_personal'),
  account('coins', 'crypto'),
  account('dollars', 'savings', 'USD'),
];
const interest = (accountId: string, amount: number, date = '2026-10-01') => ({
  accountId,
  kind: 'interest' as const,
  date,
  amount,
});

describe('taxable interest', () => {
  it('leaves out ISAs, pensions and crypto rewards', () => {
    expect(ACCOUNT_TYPES.filter(hasTaxableInterest)).toEqual(['general', 'savings', 'current']);
    const flows = ACCOUNTS.map((a) => interest(a.id, 1_000));
    expect(summarizeInterest(2026, ACCOUNTS, flows, null)).toMatchObject({
      total: 2_000,
      allowance: null,
      notCounted: 1,
    });
  });

  it('adds up one tax year, the account with the most first', () => {
    const flows = [
      interest('savings', 100, '2026-04-06'),
      interest('savings', 200, '2027-04-05'),
      interest('savings', 5_000, '2026-04-05'),
      interest('general', 900),
      { ...interest('general', 7_000), kind: 'dividend' as const },
    ];
    const { total, accounts } = summarizeInterest(2026, ACCOUNTS, flows, 'basic');
    expect(total).toBe(1_200);
    expect(accounts.map((a) => [a.id, a.amount])).toEqual([
      ['general', 900],
      ['savings', 300],
    ]);
  });

  it('does not take interest charged off interest earned', () => {
    const flows = [interest('savings', 500), interest('general', -400)];
    const result = summarizeInterest(2026, ACCOUNTS, flows, 'basic');
    expect(result.total).toBe(500);
    expect(result.accounts).toHaveLength(1);
  });

  it.each([
    ['basic', 100_000, 40_000],
    ['higher', 50_000, 0],
    ['additional', 0, 0],
  ] as const)('gives the %s rate its allowance', (band, limit, left) => {
    const { allowance } = summarizeInterest(2026, ACCOUNTS, [interest('savings', 60_000)], band);
    expect(allowance).toEqual({ limit, used: 60_000, left });
  });

  it('can be recorded only where it can be taxed', () => {
    expect(paymentKindsOf('savings')).toEqual(['contribution', 'withdrawal', 'interest']);
    expect(paymentKindsOf('isa_cash')).toEqual(['contribution', 'withdrawal']);
  });
});
