import { describe, expect, it } from 'vitest';
import {
  add,
  formatMoney,
  MAX_MINOR_AMOUNT,
  money,
  MoneyError,
  negate,
  parseDecimalMinor,
  parseMoney,
  readSum,
  sum,
} from '../src/index';

describe('money', () => {
  it('reads and writes plain decimal text', () => {
    expect(parseMoney('1250.05', 'GBP').amount).toBe(125_005);
    expect(formatMoney(money(-5, 'GBP'))).toBe('-0.05');
    expect(formatMoney(money(1500, 'JPY'))).toBe('1500');
  });

  it('refuses more places than the currency has, and text that is not a number', () => {
    expect(() => parseMoney('1.005', 'GBP')).toThrow('MONEY_TOO_PRECISE');
    expect(() => parseMoney('1,000', 'GBP')).toThrow('MONEY_PARSE_INVALID');
    expect(parseDecimalMinor(' 3.3300 ', 2)).toEqual({ ok: true, value: 333 });
  });

  it('adds in one currency only, within the limit', () => {
    expect(add(money(1, 'GBP'), money(2, 'GBP')).amount).toBe(3);
    expect(sum([money(5, 'GBP'), negate(money(7, 'GBP'))], 'GBP').amount).toBe(-2);
    expect(() => add(money(1, 'GBP'), money(1, 'USD'))).toThrow(MoneyError);
    expect(() => add(money(MAX_MINOR_AMOUNT, 'GBP'), money(1, 'GBP'))).toThrow(MoneyError);
  });
});

describe('a sum typed as an amount', () => {
  it.each([
    ['12.50+8', '20.50'],
    ['100−2.5×4', '90.00'],
    ['10÷3', '3.33'],
    ['0.01÷2', '0.01'],
    ['12.50+', '12.50'],
    ['5−8', '-3.00'],
  ])('reads %s as %s', (text, total) => {
    expect(readSum(text, 'GBP')).toBe(total);
  });

  it.each(['', '+5', '5++5', '5÷0', '1.005+1', '1e3+1', `${'9'.repeat(99)}+1`])(
    'has no total for "%s"',
    (text) => {
      expect(readSum(text, 'GBP')).toBeNull();
    },
  );

  it('keeps to the digits of the currency', () => {
    expect(readSum('1500+0.5', 'JPY')).toBeNull();
    expect(readSum('1500÷7', 'JPY')).toBe('214');
  });
});
