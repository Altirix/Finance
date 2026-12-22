import { currencyExponent, HOME_CURRENCY, readDecimal } from '@finance/core';

/** The typed amount in minor units, or what is wrong with it. */
export function readAmount(
  text: string,
  currency: string,
): { amount: number; error: null } | { amount: null; error: string } {
  if (text.trim() === '') return { amount: null, error: 'Enter an amount' };
  const read = readDecimal(text, currencyExponent(currency), { loose: true, extraZeros: true });
  if (read.ok) return { amount: read.value, error: null };
  const errors = {
    invalid: 'Enter an amount such as 1250.50',
    precision: 'Use no more than two decimal places',
    range: 'That amount is too large',
  };
  return { amount: null, error: errors[read.problem] };
}

/** An amount in pounds of zero or more. An empty field is zero when `optional`. */
export function readPounds(text: string, optional = false) {
  if (optional && text.trim() === '') return { amount: 0, error: null };
  const read = readAmount(text, HOME_CURRENCY);
  return read.amount !== null && read.amount < 0
    ? { amount: null, error: 'Enter zero or more' }
    : read;
}

/** What is wrong with a day from a date field, or null. */
export function dayError(day: string, today: string): string | null {
  if (day === '') return 'Enter a date';
  return day > today ? 'The date is in the future' : null;
}

/** A typed yearly rate as decimal text ("6.25"), or what is wrong with it. */
export function readRate(
  text: string,
  places = 2,
): { rate: string; error: null } | { rate: null; error: string } {
  if (text.trim() === '') return { rate: null, error: 'Enter a rate' };
  const read = readDecimal(text, places, { loose: true, extraZeros: true });
  const one = 10 ** places;
  if (!read.ok || read.value < 0 || read.value >= 100 * one) {
    return { rate: null, error: 'Enter a rate such as 6.25' };
  }
  return { rate: (read.value / one).toFixed(places), error: null };
}

/** A yearly rate of at most `max` percent. */
export function readRateUpTo(text: string, max: number) {
  const read = readRate(text);
  return read.rate !== null && Number(read.rate) > max
    ? { rate: null, error: `Enter ${max}% or less` }
    : read;
}

/** A typed whole percentage from 0 to 100. An empty field is zero. */
export function readPercent(
  text: string,
): { percent: number; error: null } | { percent: null; error: string } {
  if (text.trim() === '') return { percent: 0, error: null };
  const read = readDecimal(text, 0, { loose: true, extraZeros: true });
  return read.ok && read.value >= 0 && read.value <= 100
    ? { percent: read.value, error: null }
    : { percent: null, error: 'Enter a whole number from 0 to 100' };
}
