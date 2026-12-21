import { describe, expect, it } from 'vitest';
import { addDecimals, costFromOrders, holdingGain, sumKnown, type DatedOrder } from '../src/index';

const date = '2026-05-01';
const buy = (quantity: string, total: number): DatedOrder => ({
  side: 'buy',
  quantity,
  total,
  date,
});
const sell = (quantity: string, total: number): DatedOrder => ({
  ...buy(quantity, total),
  side: 'sell',
});

describe('costFromOrders', () => {
  it('takes the average cost off for a sale, whatever it was sold for', () => {
    const orders = [buy('10', 1_000), buy('10', 2_000), sell('5', 9_999)];
    expect(costFromOrders(orders, '15.000')).toBe(2_250);
  });

  it('starts again after everything was sold', () => {
    expect(costFromOrders([buy('0.1', 500), sell('0.1', 700), buy('0.2', 900)], '0.2')).toBe(900);
  });

  it('does not know the cost when orders are missing', () => {
    expect(costFromOrders([], '1')).toBeNull();
    expect(costFromOrders([buy('1', 100)], '1.000000000000000001')).toBeNull();
    expect(costFromOrders([sell('1', 100), buy('2', 100)], '1')).toBeNull();
  });
});

it('works out the gain on what is held', () => {
  expect(holdingGain({ cost: 1_000, value: 1_250 })).toEqual({ gain: 250, returned: 0.25 });
  expect(holdingGain({ cost: 0, value: 50 })).toEqual({ gain: 50, returned: null });
  expect(holdingGain({ cost: null, value: 50 })).toBeNull();
});

it('adds up exactly, and only what is known', () => {
  expect(addDecimals(['0.1', '0.2'])).toBe('0.3');
  expect(addDecimals(['1', '-1.5'])).toBe('-0.5');
  expect(sumKnown([1, 2])).toBe(3);
  expect(sumKnown([1, null])).toBeNull();
});
