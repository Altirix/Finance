import { describe, expect, it } from 'vitest';
import {
  accountHistory,
  addDays,
  compareWithIndex,
  type AccountHistory,
  type Comparison,
  type FlowOnDay,
  type IndexPrice,
  type RecordedValue,
} from '../src/index';

function history(
  values: readonly RecordedValue[],
  flows: readonly FlowOnDay[] = [],
): AccountHistory {
  const found = accountHistory(values, flows);
  if (found === null) throw new Error('no history');
  return found;
}
function compare(
  histories: readonly AccountHistory[],
  prices: readonly IndexPrice[],
  from?: string,
): Comparison {
  const found = compareWithIndex(histories, prices, from);
  if (found === null) throw new Error('nothing to compare');
  return found;
}

/** A price for each day from `from` to `to`; `at` names the days on which it changes. */
function daily(from: string, to: string, at: Readonly<Record<string, string>>): IndexPrice[] {
  const prices: IndexPrice[] = [];
  let price = '100';
  for (let date = from; date <= to; date = addDays(date, 1)) {
    price = at[date] ?? price;
    prices.push({ date, price });
  }
  return prices;
}

/** The example of docs/benchmark.md. Change both together. */
const EXAMPLE = history(
  [
    { date: '2025-12-31', value: 1_000_000 },
    { date: '2026-01-31', value: 1_050_000 },
    { date: '2026-02-28', value: 1_138_500 },
  ],
  [{ date: '2026-02-01', kind: 'contribution', amount: 100_000 }],
);
const PRICES = daily('2025-12-31', '2026-02-28', { '2026-01-31': '104', '2026-02-28': '105' });

describe('comparison with an index', () => {
  it('matches the worked example', () => {
    const { summary, points } = compare([EXAMPLE], PRICES);
    expect(summary).toMatchObject({
      from: '2025-12-31',
      to: '2026-02-28',
      value: 1_138_500,
      indexValue: 1_150_962,
      hasPayments: true,
    });
    expect(summary.returned).toBeCloseTo(0.0395, 6);
    expect(summary.indexReturned).toBeCloseTo(0.05, 4);
    expect(points).toEqual([
      { date: '2025-12-31', value: 1_000_000, indexValue: 1_000_000 },
      { date: '2026-01-31', value: 1_050_000, indexValue: 1_040_000 },
      { date: '2026-02-28', value: 1_138_500, indexValue: 1_150_962 },
    ]);
  });

  it('is level with the index for an account that holds nothing else', () => {
    const same = history(
      [
        { date: '2026-01-01', value: 100_000 },
        { date: '2026-01-10', value: 330_000 },
        { date: '2026-01-20', value: 165_000 },
      ],
      [
        { date: '2026-01-05', kind: 'contribution', amount: 200_000 },
        { date: '2026-01-15', kind: 'withdrawal', amount: -165_000 },
      ],
    );
    const prices = daily('2026-01-01', '2026-01-20', { '2026-01-08': '110' });
    const { summary } = compare([same], prices);
    expect(summary.indexValue).toBe(summary.value);
    expect(summary.indexReturned).toBeCloseTo(summary.returned ?? 0, 10);
  });

  it('starts at the first recorded value that the index has a price for', () => {
    const prices = PRICES.filter((p) => p.date >= '2026-01-15');
    const { summary, points } = compare([EXAMPLE], prices);
    expect(summary).toMatchObject({ from: '2026-01-31', value: 1_138_500, indexValue: 1_161_058 });
    expect(points).toHaveLength(2);
    // Asking for more does not change it.
    expect(compare([EXAMPLE], prices, '2026-01-01').summary).toEqual(summary);
  });

  it('starts a period with the value of the account, at the price of the day it was recorded', () => {
    const { summary } = compare([EXAMPLE], PRICES, '2026-02-10');
    // 10,500.00 at 104, and the payment that the next value brings in.
    expect(summary).toMatchObject({ from: '2026-02-10', indexValue: 1_161_058 });
  });

  it('compares each account up to its own last value', () => {
    const quiet = history([
      { date: '2025-12-31', value: 500_000 },
      { date: '2026-01-31', value: 520_000 },
    ]);
    const { summary, points } = compare([EXAMPLE, quiet], PRICES);
    // The index went on to 105, but the second account has no value there.
    expect(summary.indexValue).toBe(1_150_962 + 520_000);
    expect(points[0]).toEqual({ date: '2025-12-31', value: 1_500_000, indexValue: 1_500_000 });
  });

  it('cancels a transfer between two accounts', () => {
    const left = history(
      [
        { date: '2026-01-01', value: 100_000 },
        { date: '2026-01-10', value: 0 },
      ],
      [{ date: '2026-01-10', kind: 'transfer_out', amount: -120_000 }],
    );
    const joined = history(
      [
        { date: '2026-01-01', value: 50_000 },
        { date: '2026-01-10', value: 170_000 },
      ],
      [{ date: '2026-01-10', kind: 'transfer_in', amount: 120_000 }],
    );
    const prices = daily('2026-01-01', '2026-01-10', { '2026-01-10': '110' });
    expect(compare([left, joined], prices).summary).toMatchObject({
      value: 170_000,
      indexValue: 165_000,
    });
  });

  it('uses the last price for a week, and none after that', () => {
    const upTo = (date: string) => PRICES.filter((p) => p.date <= date);
    expect(compare([EXAMPLE], upTo('2026-02-21')).summary.to).toBe('2026-02-28');
    expect(compare([EXAMPLE], upTo('2026-02-20')).summary.to).toBe('2026-01-31');
  });

  it('leaves out prices from before a gap', () => {
    const without = (from: string, to: string) =>
      PRICES.filter((p) => p.date <= from || p.date >= to);
    expect(compare([EXAMPLE], without('2026-01-10', '2026-01-17')).summary.from).toBe('2025-12-31');
    expect(compare([EXAMPLE], without('2026-01-10', '2026-01-18')).summary.from).toBe('2026-01-31');
  });

  it('is null when there is nothing to compare', () => {
    expect(compareWithIndex([], PRICES)).toBeNull();
    expect(compareWithIndex([EXAMPLE], [])).toBeNull();
    expect(compareWithIndex([EXAMPLE], [{ date: '2026-06-01', price: '100' }])).toBeNull();
  });
});
