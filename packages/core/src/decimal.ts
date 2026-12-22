import { currencyExponent } from './money/currency';
import { moneyFromBigInt, type Money } from './money/money';
import { divRound } from './money/rounding';

/*
 * Quantities, unit prices and exchange rates: exact decimals kept as text ("0.00012345"), never as
 * a JavaScript number. Crypto needs up to 18 places, which a number cannot hold. Money amounts are
 * integer minor units instead (money/). The database column is numeric(38, 18).
 */

export const DECIMAL_PLACES = 18;
const MAX_WHOLE_DIGITS = 20;
const SCALE = 10n ** BigInt(DECIMAL_PLACES);
const PATTERN = new RegExp(`^-?\\d{1,${MAX_WHOLE_DIGITS}}(\\.\\d{1,${DECIMAL_PLACES}})?$`);

/** Plain digits only: no exponent, no grouping, no "+", at most 18 places. */
export function isDecimal(text: string): boolean {
  return PATTERN.test(text);
}

/** The decimal times 10^18. Throws RangeError for text that `isDecimal` refuses. */
export function decimalToScaled(text: string): bigint {
  if (!isDecimal(text)) throw new RangeError('Not a plain decimal');
  const negative = text.startsWith('-');
  const [whole = '0', fraction = ''] = (negative ? text.slice(1) : text).split('.');
  const scaled = BigInt(whole) * SCALE + BigInt(fraction.padEnd(DECIMAL_PLACES, '0'));
  return negative ? -scaled : scaled;
}

/** The text of a decimal held as an integer times 10^18, without zeros at its end. */
export function scaledToDecimal(scaled: bigint): string {
  const abs = scaled < 0n ? -scaled : scaled;
  const fraction = (abs % SCALE).toString().padStart(DECIMAL_PLACES, '0').replace(/0+$/, '');
  const body = `${abs / SCALE}${fraction === '' ? '' : `.${fraction}`}`;
  return scaled < 0n ? `-${body}` : body;
}

/** One text for each value: "1.50" and "1.500000000000000000" both give "1.5". */
export const normalizeDecimal = (text: string): string => scaledToDecimal(decimalToScaled(text));

/** The exact sum. Throws RangeError for text that `isDecimal` refuses. */
export const addDecimals = (items: readonly string[]): string =>
  scaledToDecimal(items.reduce((total, item) => total + decimalToScaled(item), 0n));

/** a times b, rounded to 18 places. */
export const multiplyDecimals = (a: string, b: string): string =>
  scaledToDecimal(divRound(decimalToScaled(a) * decimalToScaled(b), SCALE, 'halfEven'));

/** a divided by b, rounded to 18 places. Throws RangeError when b is 0. */
export const divideDecimals = (a: string, b: string): string =>
  scaledToDecimal(divRound(decimalToScaled(a) * SCALE, decimalToScaled(b), 'halfEven'));

/** `quantity` times `unitPrice` (in major units of `currency`), rounded half away from zero. */
export function valueOf(quantity: string, unitPrice: string, currency: string): Money {
  const product = decimalToScaled(quantity) * decimalToScaled(unitPrice);
  const minor = product * 10n ** BigInt(currencyExponent(currency));
  return moneyFromBigInt(divRound(minor, SCALE * SCALE, 'halfAwayFromZero'), currency);
}

/** Unit prices worked out from a total keep this many places. */
const DERIVED_PRICE_PLACES = 8;

/** What one unit cost when `quantity` (above zero) cost `total`, in major units. */
export function unitPriceOf(total: Money, quantity: string): string {
  const step = 10n ** BigInt(DECIMAL_PLACES - DERIVED_PRICE_PLACES);
  const numerator = BigInt(total.amount) * SCALE * 10n ** BigInt(DERIVED_PRICE_PLACES);
  const denominator = decimalToScaled(quantity) * 10n ** BigInt(currencyExponent(total.currency));
  return scaledToDecimal(divRound(numerator, denominator, 'halfAwayFromZero') * step);
}
