import { describe, expect, it } from 'vitest';
import {
  ACCOUNT_TYPES,
  canTransfer,
  holdsMoney,
  isDebt,
  netWorthOf,
  paidHistory,
  potOf,
  tracksGrowth,
} from '../src/index';

const HOME = [
  { date: '2026-03-01', value: 300_000 },
  { date: '2026-01-01', value: 280_000 },
];
const MORTGAGE = [
  { date: '2026-02-01', value: -200_000 },
  { date: '2026-03-01', value: -190_000 },
];

describe('net worth', () => {
  it('counts each account from its first value on, whatever order the values come in', () => {
    expect(netWorthOf([HOME, MORTGAGE])).toEqual([
      { date: '2026-01-01', owned: 280_000, owed: 0 },
      { date: '2026-02-01', owned: 280_000, owed: 200_000 },
      { date: '2026-03-01', owned: 300_000, owed: 190_000 },
    ]);
  });

  it('adds up what is owned and what is owed, an overdraft too', () => {
    const today = (value: number) => [{ date: '2026-01-01', value }];
    expect(netWorthOf([today(500), today(200), today(-30), today(-5), today(0)])).toEqual([
      { date: '2026-01-01', owned: 700, owed: 35 },
    ]);
  });

  it('starts a period with what was known on its first day', () => {
    expect(netWorthOf([HOME, MORTGAGE], '2026-02-15')).toEqual([
      { date: '2026-02-15', owned: 280_000, owed: 200_000 },
      { date: '2026-03-01', owned: 300_000, owed: 190_000 },
    ]);
    expect(netWorthOf([HOME, MORTGAGE], '2026-02-01')).toHaveLength(2);
    expect(netWorthOf([HOME], '2025-06-01').map((p) => p.date)).toEqual([
      '2026-01-01',
      '2026-03-01',
    ]);
  });

  it('is empty without a value', () => {
    expect(netWorthOf([])).toEqual([]);
    expect(netWorthOf([[]], '2026-01-01')).toEqual([]);
  });
});

describe('homes and debts', () => {
  const others = ACCOUNT_TYPES.filter((type) => !holdsMoney(type));

  it('are told apart from accounts with money in them', () => {
    expect(others).toEqual([
      'home',
      'other_owned',
      'mortgage',
      'loan',
      'student_loan',
      'credit_card',
      'other_debt',
    ]);
    expect(others.filter(isDebt)).toEqual(others.slice(2));
    expect(isDebt('current')).toBe(false);
  });

  it('have no growth, transfers or part in the forecast', () => {
    const all = { countSavings: true, countCrypto: true };
    for (const type of others) {
      expect(tracksGrowth(type)).toBe(false);
      expect(canTransfer(type, 'savings')).toBe(false);
      expect(canTransfer('savings', type)).toBe(false);
      expect(potOf({ type, currency: 'GBP' }, all)).toBeNull();
    }
    expect(tracksGrowth('general')).toBe(true);
    expect(canTransfer('current', 'savings')).toBe(true);
  });

  it('are not listed under money in and out', () => {
    const account = (id: string, type: 'home' | 'general') => ({
      id,
      name: id,
      type,
      currency: 'GBP',
    });
    const { accounts } = paidHistory(
      [account('a', 'home'), account('b', 'general')],
      [],
      '2026-12-01',
    );
    expect(accounts.map((a) => a.id)).toEqual(['b']);
  });
});
