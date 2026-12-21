import { currencyExponent, readDecimal } from '@finance/core';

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

/** What is wrong with a day from a date field, or null. */
export function dayError(day: string, today: string): string | null {
  if (day === '') return 'Enter a date';
  return day > today ? 'The date is in the future' : null;
}
