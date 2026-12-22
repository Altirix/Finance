import { formatMoney, money, normalizeDecimal } from '@finance/core';

/** Excel reads a CSV file as UTF-8 only when it starts with this. */
const BYTE_ORDER_MARK = '\uFEFF';

/** A spreadsheet runs text that starts with one of these as a formula. Names come from files. */
const FORMULA_START = /^[=+\-@\t\r＝＋－＠]/;

/** One cell. Numbers are made by `amount` and `quantity`, so a minus sign in front is kept. */
export interface Cell {
  readonly plain: string;
}

const EMPTY: Cell = { plain: '' };

/** Money as "1250.00". Null, which is unknown, is an empty cell and never 0. */
export const amount = (minor: number | null, currency: string): Cell =>
  minor === null ? EMPTY : { plain: formatMoney(money(minor, currency)) };

/** An exact decimal without the zeros the database adds. */
export const quantity = (text: string | null): Cell =>
  text === null ? EMPTY : { plain: normalizeDecimal(text) };

function write(cell: Cell | string | null): string {
  if (cell === null) return '';
  if (typeof cell !== 'string') return cell.plain;
  const safe = FORMULA_START.test(cell) ? `'${cell}` : cell;
  return /[",;\t\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** A CSV file with a row of names first. */
export const csvFile = (
  names: readonly string[],
  rows: readonly (readonly (Cell | string | null)[])[],
): string =>
  BYTE_ORDER_MARK + [names, ...rows].map((row) => `${row.map(write).join(',')}\r\n`).join('');
