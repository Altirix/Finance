import { describe, expect, it } from 'vitest';
import { decimalText, inMajorUnits } from '../src/providers/numbers';

describe('decimalText', () => {
  it.each([
    [1.5, '1.5'],
    ['0.00000000', '0'],
    [1e-7, '0.0000001'],
    ['1.25E-8', '0.0000000125'],
    [-2.5e3, '-2500'],
    ['12.5e1', '125'],
    ['007.10', '7.1'],
    ['0.12345678901234567890', '0.123456789012345678'],
    ['-0', '0'],
  ])('reads %s as %s', (given, text) => expect(decimalText(given)).toBe(text));

  it.each(['', 'abc', '1,000', NaN, Infinity, '1'.repeat(30)])('refuses %s', (given) =>
    expect(decimalText(given)).toBeNull(),
  );
});

it('turns pence into pounds', () => {
  expect(inMajorUnits('8123.5', 'GBX')).toEqual({ price: '81.235', currency: 'GBP' });
  expect(inMajorUnits('10', 'USD')).toEqual({ price: '10', currency: 'USD' });
});
