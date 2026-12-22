import { expect, it } from 'vitest';
import { divideDecimals, multiplyDecimals } from '../src/index';

it('multiplies and divides decimals exactly', () => {
  expect(multiplyDecimals('0.00012345', '-2')).toBe('-0.0002469');
  expect(divideDecimals('1', '3')).toBe('0.333333333333333333');
  expect(() => divideDecimals('1', '0')).toThrow(RangeError);
});
