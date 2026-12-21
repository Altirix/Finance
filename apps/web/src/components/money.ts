import { formatMoney } from '@finance/core';

// The one place that turns minor units into text for a person. Digits come from core
// `formatMoney` (integer maths).

const SYMBOLS: Readonly<Record<string, string>> = { GBP: '£', USD: '$', EUR: '€' };

export const currencySymbol = (code: string): string => SYMBOLS[code] ?? code;

/** A narrow no-break space between symbol and digits: never breaks a line. */
const MONEY_GAP = '\u202f';

/** "£ 1,250.00", "−£ 5.00" with a real minus sign. */
export function formatAmount(amount: number, currency: string): string {
  const [whole = '0', fraction] = formatMoney({ amount: Math.abs(amount), currency }).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const digits = fraction === undefined ? grouped : `${grouped}.${fraction}`;
  return `${amount < 0 ? '\u2212' : ''}${currencySymbol(currency)}${MONEY_GAP}${digits}`;
}

/** Plain decimal text for an input field: 1250 GBP gives "12.50". */
export const amountToInputText = (amount: number, currency: string): string =>
  formatMoney({ amount, currency });

/**
 * Clean text typed or pasted into a money field: symbols, letters, spaces and thousands commas go.
 * A minus stays at the start only, for an account that is overdrawn.
 */
export function cleanAmountText(raw: string): string {
  const kept = raw.replace(/\u2212/g, '-').replace(/[^0-9.-]/g, '');
  return kept.slice(0, 1) + kept.slice(1).replace(/-/g, '');
}
