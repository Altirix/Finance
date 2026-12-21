import {
  DECIMAL_PLACES,
  isDecimal,
  multiplyDecimals,
  normalizeDecimal,
  valueOf,
} from '@finance/core';
import { z } from 'zod';

/** Plain decimal text from "1.50", 1.5 or 1.2e-7, cut after 18 places. Null when it is none. */
export function decimalText(value: string | number): string | null {
  const parts = /^([+-]?)(\d+)(?:\.(\d*))?(?:[eE]([+-]?\d{1,2}))?$/.exec(String(value).trim());
  if (parts === null) return null;
  const [, sign = '', whole = '', fraction = '', exponent = '0'] = parts;
  const point = whole.length + Number(exponent);
  const digits = (whole + fraction).padStart(
    whole.length + fraction.length - Math.min(point, 0),
    '0',
  );
  const at = Math.max(point, 0);
  const left = digits.slice(0, at).padEnd(at, '0').replace(/^0+/, '');
  const right = digits.slice(at, at + DECIMAL_PLACES);
  const text = `${sign === '-' ? '-' : ''}${left || '0'}${right === '' ? '' : `.${right}`}`;
  return isDecimal(text) ? normalizeDecimal(text) : null;
}

/** A number in an answer, as JSON number or text, read as exact decimal text. */
export const Decimal = z.union([z.string(), z.number()]).transform((value, ctx) => {
  const text = decimalText(value);
  if (text !== null) return text;
  ctx.addIssue({ code: 'custom', message: 'Not a decimal' });
  return z.NEVER;
});

export const POUNDS = 'GBP';

/** Minor units of a decimal amount in major units. */
export const minorOf = (amount: string, currency: string = POUNDS): number =>
  valueOf(amount, '1', currency).amount;

export const isZero = (decimal: string): boolean => /^-?0(\.0+)?$/.test(decimal);
export const isNegative = (decimal: string): boolean => decimal.startsWith('-');
export const absolute = (decimal: string): string => decimal.replace(/^-/, '');
export const negated = (decimal: string): string =>
  isZero(decimal) ? '0' : isNegative(decimal) ? absolute(decimal) : `-${decimal}`;

/** UK shares quoted in pence become pounds; other prices stay as they are. */
export function inMajorUnits(price: string, currency: string): { price: string; currency: string } {
  return currency === 'GBX' || currency === 'GBp'
    ? { price: multiplyDecimals(price, '0.01'), currency: POUNDS }
    : { price, currency: currency.toUpperCase() };
}
