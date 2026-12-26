import { formatMoney } from '@finance/core';
import { amountsHidden } from './hidden-amounts';

// The one place that turns minor units into text for a person. Digits come from core
// `formatMoney` (integer maths). While amounts are hidden (hidden-amounts.ts) the digits are dots;
// signs and percentages stay.

const SYMBOLS: Readonly<Record<string, string>> = { GBP: '£', USD: '$', EUR: '€' };

export const currencySymbol = (code: string): string => SYMBOLS[code] ?? code;

/** A narrow no-break space between symbol and digits: never breaks a line. */
const MONEY_GAP = '\u202f';

/** What stands for the digits of a hidden amount: always as long, so it says nothing of the size. */
const DOTS = '••••';

/** "£ 1,250.00", "−£ 5.00" with a real minus sign. */
export function formatAmount(amount: number, currency: string): string {
  const [whole = '0', fraction] = formatMoney({ amount: Math.abs(amount), currency }).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const digits = fraction === undefined ? grouped : `${grouped}.${fraction}`;
  return withSymbol(amount, currency, digits);
}

const withSymbol = (amount: number, currency: string, digits: string): string =>
  `${amount < 0 ? '\u2212' : ''}${currencySymbol(currency)}${MONEY_GAP}${amountsHidden() ? DOTS : digits}`;

/** How many units are held or traded: with a public price it gives the amount away. */
export const formatQuantity = (quantity: string): string => (amountsHidden() ? DOTS : quantity);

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

const MARKS: Readonly<Record<string, string>> = { '-': '−', '*': '×', '/': '÷', ':': '÷' };

/**
 * Clean text typed or pasted into an amount field that takes sums (core `readSum`): "12.50 + 3*2"
 * gives "12.50+3×2". Of two marks in a row the last one counts, as on a calculator; a minus before
 * the first number is its sign.
 */
export function cleanSumText(raw: string): string {
  const marked = raw.replace(/[-*/:]/g, (c) => MARKS[c] ?? c).replace(/[^0-9.+−×÷]/g, '');
  const sign = /^[+×÷]*−/.test(marked) ? '-' : '';
  return sign + marked.replace(/^[+−×÷]+/, '').replace(/[+−×÷]+(?=[+−×÷])/g, '');
}

const WHOLE_MONEY = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });

/** For an estimate, to three figures and never under a pound: "£ 1,250,000", "£ 83,400". */
export function formatRough(amount: number, currency: string): string {
  const major = Number(formatMoney({ amount: Math.abs(amount), currency }));
  const rough = WHOLE_MONEY.format(Number(major.toPrecision(3)));
  return withSymbol(amount, currency, rough);
}

/** A change with its sign: "+£ 5.00", "−£ 5.00", and no sign for zero. */
export const formatChange = (amount: number, currency: string): string =>
  `${amount > 0 ? '+' : ''}${formatAmount(amount, currency)}`;

/** 0.0523 as "+5.2%". A change too small to show has no sign: "0.0%". */
export function formatPercent(part: number): string {
  const digits = (Math.abs(part) * 100).toFixed(1).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const sign = digits === '0.0' ? '' : part < 0 ? '\u2212' : '+';
  return `${sign}${digits}%`;
}

/** 0.0024 as "0.24%": a share that is small and has no direction, such as a fee. */
export const formatShare = (part: number): string => `${(part * 100).toFixed(2)}%`;

const SHORT = new Intl.NumberFormat('en-GB', { notation: 'compact', maximumFractionDigits: 2 });

/** For the scale of a chart: "£12.5K". Never for an amount that matters to the penny. */
export function formatShort(amount: number, currency: string): string {
  const major = Number(formatMoney({ amount: Math.abs(amount), currency }));
  return `${amount < 0 ? '\u2212' : ''}${currencySymbol(currency)}${amountsHidden() ? DOTS : SHORT.format(major).toUpperCase()}`;
}
