import { describe, expect, it } from 'vitest';
import { decimalToScaled, isDecimal, normalizeDecimal, unitPriceOf, valueOf } from '../src/index';

describe('decimals', () => {
  it.each(['0', '12.5', '-0.000000000000000001', '99999999999999999999.9'])('reads %s', (text) => {
    expect(isDecimal(text)).toBe(true);
  });

  it.each(['', '.5', '5.', '1e3', '+1', '1,000', ' 1', '0.0000000000000000001', '1'.repeat(21)])(
    'refuses %j',
    (text) => {
      expect(isDecimal(text)).toBe(false);
      expect(() => decimalToScaled(text)).toThrow(RangeError);
    },
  );

  it('writes one text for each value', () => {
    expect(normalizeDecimal('1.500000000000000000')).toBe('1.5');
    expect(normalizeDecimal('-007.10')).toBe('-7.1');
    expect(normalizeDecimal('-0.0')).toBe('0');
    expect(normalizeDecimal('100')).toBe('100');
  });
});

describe('valueOf', () => {
  it('multiplies exactly and rounds to the penny, half away from zero', () => {
    expect(valueOf('0.1', '0.3', 'GBP').amount).toBe(3);
    expect(valueOf('1', '0.005', 'GBP').amount).toBe(1);
    expect(valueOf('-1', '0.005', 'GBP').amount).toBe(-1);
    expect(valueOf('0.00012345', '81234.56', 'GBP').amount).toBe(1003);
  });

  it('uses the minor units of the currency', () => {
    expect(valueOf('3', '1500.4', 'JPY')).toEqual({ amount: 4501, currency: 'JPY' });
  });
});

describe('unitPriceOf', () => {
  it('divides a total by a quantity', () => {
    expect(unitPriceOf({ amount: 22_271, currency: 'GBP' }, '5')).toBe('44.542');
    expect(unitPriceOf({ amount: 10_000, currency: 'GBP' }, '3')).toBe('33.33333333');
    expect(unitPriceOf({ amount: 0, currency: 'GBP' }, '3')).toBe('0');
  });
});
