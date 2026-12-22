import { describe, expect, it } from 'vitest';
import { MixTarget, mixOf, mixPartName } from '../src/index';

const none = { shares: 0, bonds: 0, cash: 0, crypto: 0 };

describe('mixOf', () => {
  it('gives the example of docs/target-mix.md', () => {
    const { total, rows, next } = mixOf({
      amounts: { shares: 14_000_00, bonds: 1_000_00, cash: 5_000_00, crypto: 0 },
      target: { ...none, shares: 80, bonds: 10, cash: 10 },
    });
    expect(total).toBe(20_000_00);
    expect(rows).toEqual([
      { part: 'shares', amount: 14_000_00, share: 70, target: 80, gap: 2_000_00 },
      { part: 'bonds', amount: 1_000_00, share: 5, target: 10, gap: 1_000_00 },
      { part: 'cash', amount: 5_000_00, share: 25, target: 10, gap: -3_000_00 },
    ]);
    expect(next?.part).toBe('shares');
  });

  it('has no gaps without a target', () => {
    const { rows, next } = mixOf({ amounts: { ...none, bonds: 300, crypto: 100 }, target: null });
    expect(rows).toEqual([
      { part: 'bonds', amount: 300, share: 75, target: null, gap: 0 },
      { part: 'crypto', amount: 100, share: 25, target: null, gap: 0 },
    ]);
    expect(next).toBeNull();
  });

  it('lists what is wanted and not owned yet', () => {
    const { rows, next } = mixOf({
      amounts: { ...none, cash: 1_000 },
      target: { ...none, cash: 50, crypto: 50 },
    });
    expect(rows.map((r) => r.part)).toEqual(['cash', 'crypto']);
    expect(next).toEqual({ part: 'crypto', amount: 0, share: null, target: 50, gap: 500 });
  });

  it('is on target when less than 1% of the whole is out of place', () => {
    const target = { ...none, shares: 80, cash: 20 };
    const near = mixOf({ amounts: { ...none, shares: 7_901, cash: 2_099 }, target });
    expect(near.rows.map((r) => r.gap)).toEqual([0, 0]);
    expect(near.next).toBeNull();
    const out = mixOf({ amounts: { ...none, shares: 7_900, cash: 2_100 }, target });
    expect(out.rows.map((r) => r.gap)).toEqual([100, -100]);
    expect(out.next?.part).toBe('shares');
  });

  it('is empty when nothing is owned', () => {
    expect(mixOf({ amounts: none, target: null })).toEqual({ total: 0, rows: [], next: null });
  });
});

it('takes a target only when it adds up to 100%', () => {
  const adds = (shares: number, cash: number) =>
    MixTarget.safeParse({ ...none, shares, cash }).success;
  expect(adds(80, 20)).toBe(true);
  expect(adds(100, 0)).toBe(true);
  expect(adds(80, 10)).toBe(false);
  expect(adds(120, -20)).toBe(false);
  expect(adds(80.5, 19.5)).toBe(false);
});

it('names each part', () => {
  expect(mixPartName('shares')).toBe('Shares');
});
