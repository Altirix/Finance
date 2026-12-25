import { describe, expect, it } from 'vitest';
import {
  accountHistory,
  growthOf,
  monthsBefore,
  type AccountHistory,
  type FlowOnDay,
  type Growth,
  type OrderOnDay,
  type RecordedValue,
} from '../src/index';

function history(
  values: readonly RecordedValue[],
  flows: readonly FlowOnDay[] = [],
  orders: readonly OrderOnDay[] = [],
): AccountHistory {
  const found = accountHistory(values, flows, orders);
  if (found === null) throw new Error('no history');
  return found;
}
function growth(histories: readonly AccountHistory[], from?: string): Growth {
  const found = growthOf(histories, from);
  if (found === null) throw new Error('no growth');
  const { start, paidIn, bonus, gain, value } = found.summary;
  expect(start + paidIn + bonus + gain).toBe(value);
  return found;
}

/** The example of docs/gains.md. Change both together. */
const EXAMPLE = history(
  [
    { date: '2025-12-31', value: 1_000_000 },
    { date: '2026-01-31', value: 1_050_000 },
    { date: '2026-02-28', value: 1_138_500 },
  ],
  [{ date: '2026-02-01', kind: 'contribution', amount: 100_000 }],
);

describe('growth of an account', () => {
  it('matches the worked example', () => {
    const { summary, points } = growth([EXAMPLE]);
    expect(summary).toMatchObject({
      from: '2025-12-31',
      to: '2026-02-28',
      start: 1_000_000,
      paidIn: 100_000,
      gain: 38_500,
      value: 1_138_500,
      yearly: null,
      hasPayments: true,
    });
    expect(summary.returned).toBeCloseTo(0.0395, 10);
    expect(points).toEqual([
      { date: '2025-12-31', value: 1_000_000, added: 1_000_000 },
      { date: '2026-01-31', value: 1_050_000, added: 1_000_000 },
      { date: '2026-02-28', value: 1_138_500, added: 1_100_000 },
    ]);
  });

  it('counts only what came after the first day of a period', () => {
    const { summary, points } = growth([EXAMPLE], '2026-02-10');
    expect(summary).toMatchObject({ from: '2026-02-10', start: 1_050_000, gain: -11_500 });
    expect(summary.returned).toBeCloseTo(-0.01, 10);
    expect(points).toHaveLength(2);
    expect(growth([EXAMPLE], '2026-03-10').summary).toMatchObject({ gain: 0, returned: null });
  });

  it('keeps a bonus and a transfer apart from growth, and dividends and fees in it', () => {
    const { summary } = growth([
      history(
        [
          { date: '2026-01-01', value: 400_000 },
          { date: '2026-01-31', value: 703_000 },
        ],
        [
          { date: '2025-12-20', kind: 'contribution', amount: 1 },
          { date: '2026-01-01', kind: 'contribution', amount: 400_000 },
          { date: '2026-01-05', kind: 'government_bonus', amount: 100_000 },
          { date: '2026-01-06', kind: 'transfer_in', amount: 250_000 },
          { date: '2026-01-07', kind: 'withdrawal', amount: -50_000 },
          { date: '2026-01-08', kind: 'dividend', amount: 900 },
          { date: '2026-01-09', kind: 'fee', amount: -200 },
        ],
        [{ date: '2026-01-10', side: 'buy', total: 5_000, fees: 50 }],
      ),
    ]);
    expect(summary).toMatchObject({
      paidIn: 200_000,
      bonus: 100_000,
      gain: 3_000,
      income: 900,
      costs: 250,
    });
  });

  it('is not misled by a large payment into a small account', () => {
    const { summary } = growth([
      history(
        [
          { date: '2026-01-01', value: 10_000 },
          { date: '2026-01-02', value: 1_020_200 },
        ],
        [{ date: '2026-01-02', kind: 'contribution', amount: 1_000_000 }],
      ),
    ]);
    expect(summary.returned).toBeCloseTo(0.0101, 4);
  });

  it('leaves out the time an account was empty', () => {
    const { summary } = growth([
      history(
        [
          { date: '2026-01-01', value: 0 },
          { date: '2026-12-31', value: 110_000 },
        ],
        [{ date: '2026-12-30', kind: 'contribution', amount: 100_000 }],
      ),
    ]);
    expect(summary.returned).toBeCloseTo(0.1, 10);
  });

  it('counts orders as payments while the cash is not known', () => {
    const values = [
      { date: '2026-01-01', value: 100_000, withoutCash: true },
      { date: '2026-01-02', value: 151_000, withoutCash: true },
      { date: '2026-01-03', value: 131_000, withoutCash: true },
    ];
    const orders: OrderOnDay[] = [
      { date: '2026-01-02', side: 'buy', total: 50_000, fees: 0 },
      { date: '2026-01-03', side: 'sell', total: 20_000, fees: 0 },
    ];
    expect(growth([history(values, [], orders)]).summary).toMatchObject({
      paidIn: 30_000,
      gain: 1_000,
      hasPayments: true,
    });
  });

  it('keeps a dividend in the growth while the cash is not known', () => {
    const { summary } = growth([
      history(
        [
          { date: '2026-01-01', value: 100_000, withoutCash: true },
          // The price falls by what is paid out.
          { date: '2026-01-02', value: 98_000, withoutCash: true },
          // It buys more, and a fee is taken from the rest.
          { date: '2026-01-03', value: 99_500, withoutCash: true },
        ],
        [
          { date: '2026-01-02', kind: 'dividend', amount: 2_000 },
          { date: '2026-01-03', kind: 'fee', amount: -500 },
        ],
        [{ date: '2026-01-03', side: 'buy', total: 1_500, fees: 0 }],
      ),
    ]);
    expect(summary).toMatchObject({ paidIn: 0, gain: -500, income: 2_000, costs: 500 });
    expect(summary.returned).toBeCloseTo(-0.005, 4);
  });

  it('does not take cash for growth on the day it becomes known, or stops being so', () => {
    const { summary, points } = growth([
      history(
        [
          { date: '2026-01-01', value: 100_000, withoutCash: true },
          { date: '2026-01-02', value: 181_000, cash: 50_000 },
          { date: '2026-01-03', value: 182_000, cash: 50_000 },
          { date: '2026-01-04', value: 134_000, withoutCash: true },
        ],
        [{ date: '2026-01-02', kind: 'contribution', amount: 90_000 }],
        [{ date: '2026-01-02', side: 'buy', total: 30_000, fees: 0 }],
      ),
    ]);
    // The investments gained 1,000, then 1,000, then 2,000.
    expect(summary).toMatchObject({ paidIn: 30_000, gain: 4_000 });
    expect(points.map((p) => p.added)).toEqual([100_000, 180_000, 180_000, 130_000]);
  });

  it('goes by the payments between a whole value and one without cash that it cannot split', () => {
    const { summary } = growth([
      history([
        { date: '2026-01-01', value: 100_000 },
        { date: '2026-01-02', value: 99_000, withoutCash: true },
      ]),
    ]);
    expect(summary).toMatchObject({ paidIn: 0, gain: -1_000 });
  });

  it('gives a yearly rate for more than a year only', () => {
    const over = (date: string) =>
      growth([
        history([
          { date: '2024-01-01', value: 100_000 },
          { date, value: 121_000 },
        ]),
      ]).summary;
    expect(over('2026-01-01').yearly).toBeCloseTo(0.1, 3);
    expect(over('2025-01-01').yearly).toBeNull();
  });

  it('says that the return is not known rather than guess', () => {
    const { summary } = growth([
      history([
        { date: '2026-01-01', value: 0 },
        { date: '2026-01-02', value: 5_000 },
      ]),
    ]);
    expect(summary).toMatchObject({ gain: 5_000, returned: null, hasPayments: false });
  });

  it('has nothing to say without a value', () => {
    expect(accountHistory([], [])).toBeNull();
    expect(growthOf([])).toBeNull();
    expect(growth([history([{ date: '2026-01-01', value: 5 }])]).summary.returned).toBeNull();
  });
});

describe('growth of several accounts', () => {
  it('takes a later account in at its first value, not as growth', () => {
    const later = history([
      { date: '2026-01-31', value: 500_000 },
      { date: '2026-02-28', value: 510_000 },
    ]);
    const { summary, points } = growth([EXAMPLE, later]);
    expect(summary).toMatchObject({ start: 1_500_000, gain: 48_500, hasPayments: false });
    expect(points[1]).toEqual({ date: '2026-01-31', value: 1_550_000, added: 1_500_000 });
    // 5%, then a loss of 105 on 16,500 at work.
    expect(summary.returned).toBeCloseTo(1.05 * (1 - 1_500 / 1_650_000) - 1, 10);
  });

  it('sees no growth in a transfer between two of them', () => {
    const [from, to] = [
      history(
        [
          { date: '2026-01-01', value: 300_000 },
          { date: '2026-01-10', value: 0 },
        ],
        [{ date: '2026-01-09', kind: 'transfer_out', amount: -300_000 }],
      ),
      history(
        [
          { date: '2026-01-01', value: 100_000 },
          { date: '2026-01-12', value: 400_000 },
        ],
        [{ date: '2026-01-10', kind: 'transfer_in', amount: 300_000 }],
      ),
    ];
    expect(growth([from, to]).summary).toMatchObject({ paidIn: 0, gain: 0, returned: 0 });
  });
});

it.each([
  ['2026-12-21', 1, '2026-11-21'],
  ['2026-03-31', 1, '2026-02-28'],
  ['2028-02-29', 12, '2027-02-28'],
  ['2026-01-15', 3, '2025-10-15'],
])('goes back from %s by %i months to %s', (day, months, before) => {
  expect(monthsBefore(day, months)).toBe(before);
});
