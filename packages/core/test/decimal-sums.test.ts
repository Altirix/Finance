import { expect, it } from 'vitest';
import { addDecimals, divideDecimals, multiplyDecimals } from '../src/index';

it('adds, multiplies and divides decimals exactly', () => {
  expect(addDecimals('0.1', '0.2')).toBe('0.3');
  expect(addDecimals('1', '-1.5')).toBe('-0.5');
  expect(multiplyDecimals('0.00012345', '-2')).toBe('-0.0002469');
  expect(divideDecimals('1', '3')).toBe('0.333333333333333333');
  expect(() => divideDecimals('1', '0')).toThrow(RangeError);
});
