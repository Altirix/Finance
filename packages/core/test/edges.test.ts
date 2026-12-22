import { describe, expect, it } from 'vitest';
import {
  add,
  currencyExponent,
  formatMoney,
  institutionName,
  isIsoDay,
  isRecord,
  MAX_MINOR_AMOUNT as MAX,
  money,
  negate,
  parseDecimalMinor,
  parseMoney,
  readDecimal,
  sum,
  valueOf,
  zero,
  type Money,
} from '../src/index';

/* The refusals, and the last value on each side of a limit. */

const NOT_MONEY: [string, Money, string][] = [
  ['part of a penny', { amount: 0.5, currency: 'GBP' }, 'MONEY_NOT_INTEGER'],
  ['no number', { amount: Number.NaN, currency: 'GBP' }, 'MONEY_NOT_INTEGER'],
  ['too much', { amount: MAX + 1, currency: 'GBP' }, 'MONEY_OUT_OF_RANGE'],
  ['too little', { amount: -MAX - 1, currency: 'GBP' }, 'MONEY_OUT_OF_RANGE'],
  ['an unknown currency', { amount: 1, currency: 'XYZ' }, 'CURRENCY_UNKNOWN'],
];

describe('money', () => {
  it.each(NOT_MONEY)('refuses %s in every sum', (_what, bad, code) => {
    const { amount, currency } = bad;
    expect(() => money(amount, currency)).toThrow(code);
    expect(() => negate(bad)).toThrow(code);
    expect(() => formatMoney(bad)).toThrow(code);
    expect(() => add(bad, money(1, 'GBP'))).toThrow(code);
    expect(() => add(money(1, 'GBP'), bad)).toThrow(code);
  });

  it('refuses a list that holds another currency or an amount that is not one', () => {
    expect(() => sum([money(1, 'USD')], 'GBP')).toThrow('CURRENCY_MISMATCH');
    expect(() => sum([], 'XYZ')).toThrow('CURRENCY_UNKNOWN');
    expect(() => sum([{ amount: 0.5, currency: 'GBP' }], 'GBP')).toThrow('MONEY_NOT_INTEGER');
  });

  it('holds the largest amount, on both sides of zero', () => {
    expect(money(MAX, 'GBP').amount).toBe(MAX);
    expect(sum([money(-MAX, 'GBP')], 'GBP').amount).toBe(-MAX);
    expect(sum([money(MAX, 'GBP')], 'GBP').amount).toBe(MAX);
    expect(() => sum([money(MAX, 'GBP'), money(1, 'GBP')], 'GBP')).toThrow('MONEY_OUT_OF_RANGE');
    expect(() => sum([money(-MAX, 'GBP'), money(-1, 'GBP')], 'GBP')).toThrow('MONEY_OUT_OF_RANGE');
    // A sum on the way may pass the limit.
    const back = [money(MAX, 'GBP'), money(MAX, 'GBP'), money(-MAX, 'GBP')];
    expect(sum(back, 'GBP').amount).toBe(MAX);
    expect(() => valueOf('99999999999', '99', 'GBP')).toThrow('MONEY_OUT_OF_RANGE');
  });

  it('has one zero', () => {
    expect(Object.is(money(-0, 'GBP').amount, 0)).toBe(true);
    expect(Object.is(parseMoney('-0', 'GBP').amount, 0)).toBe(true);
    expect(formatMoney(zero('GBP'))).toBe('0.00');
    expect(() => currencyExponent('constructor')).toThrow('CURRENCY_UNKNOWN');
  });
});

describe('readDecimal', () => {
  const invalid = { ok: false, problem: 'invalid' };
  const range = { ok: false, problem: 'range' };

  it.each(['.5', '5.', '', '-', '.', '1e3', '+1', ' 1'])('refuses %j', (text) => {
    expect(readDecimal(text, 2)).toEqual(invalid);
  });

  it('reads half-typed text only when it is told to', () => {
    expect(readDecimal('.5', 2, { loose: true })).toEqual({ ok: true, value: 50 });
    expect(readDecimal('5.', 2, { loose: true })).toEqual({ ok: true, value: 500 });
    for (const text of ['', '-', '.', 'x']) {
      expect(readDecimal(text, 2, { loose: true })).toEqual(invalid);
    }
  });

  it('takes zeros past the last place only when it is told to', () => {
    expect(readDecimal('1.500', 2)).toEqual({ ok: false, problem: 'precision' });
    expect(readDecimal('1.500', 2, { extraZeros: true })).toEqual({ ok: true, value: 150 });
    expect(readDecimal('1.505', 2, { extraZeros: true }).ok).toBe(false);
  });

  it('stops at the largest amount', () => {
    expect(readDecimal('99999999999.99', 2)).toEqual({ ok: true, value: MAX });
    expect(readDecimal(`000${MAX}`, 0)).toEqual({ ok: true, value: MAX });
    expect(readDecimal('100000000000.00', 2)).toEqual(range);
    expect(readDecimal('9'.repeat(400), 0)).toEqual(range);
  });
});

describe('parseDecimalMinor', () => {
  it('says what is wrong with a cell', () => {
    expect(parseDecimalMinor('1.005', 2)).toEqual({ ok: false, problem: 'AMOUNT_TOO_PRECISE' });
    expect(parseDecimalMinor('9'.repeat(20), 2)).toEqual({
      ok: false,
      problem: 'AMOUNT_TOO_LARGE',
    });
    // At 64 characters it is still read; past that it is not.
    expect(parseDecimalMinor(`1.${'0'.repeat(62)}`, 2)).toEqual({ ok: true, value: 100 });
    expect(parseDecimalMinor(`1.${'0'.repeat(63)}`, 2)).toEqual({
      ok: false,
      problem: 'AMOUNT_INVALID',
    });
  });
});

describe('unknown values', () => {
  it('are records only when they are plain objects', () => {
    expect([{}, { a: 1 }].every(isRecord)).toBe(true);
    expect([null, undefined, [], 'text', 1].some(isRecord)).toBe(false);
  });

  it('are shown as they are when no provider has that name', () => {
    expect(institutionName('ajbell')).toBe('AJ Bell');
    expect(institutionName('constructor')).toBe('constructor');
  });

  it('are no day with something in front', () => {
    expect(isIsoDay('x2026-12-21')).toBe(false);
  });
});
