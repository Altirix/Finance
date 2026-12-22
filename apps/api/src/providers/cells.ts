import {
  currencyExponent,
  isDecimal,
  isIsoDay,
  normalizeDecimal,
  parseDecimalMinor,
} from '@finance/core';
import type { CsvRow } from './csv';
import { FileProblem } from './types';

/* How UK providers write dates and amounts in their files. All amounts are in pounds. */

const shown = (text: string) => (text === '' ? 'nothing' : `"${text.slice(0, 40)}"`);

function wrong(row: CsvRow, column: string, wanted: string): never {
  throw new FileProblem(
    `${column} should be ${wanted}, but there is ${shown(row.cell(column))}.`,
    row.line,
  );
}

/** "£1,093.41" as "1093.41". Another currency sign stays, and is then refused as an amount. */
const plain = (text: string) => text.replace(/^(-?)£/, '$1').replace(/,(?=\d{3})/g, '');

/** An amount in pence. An empty cell or "-" is zero. */
export function poundsCell(row: CsvRow, column: string): number {
  const text = plain(row.cell(column));
  if (text === '' || text === '-') return 0;
  const read = parseDecimalMinor(text, currencyExponent('GBP'));
  return read.ok ? read.value : wrong(row, column, 'an amount in pounds');
}

/** A decimal above zero. */
export function positiveCell(row: CsvRow, column: string): string {
  const text = plain(row.cell(column));
  const value = isDecimal(text) ? normalizeDecimal(text) : '0';
  return value === '0' || value.startsWith('-') ? wrong(row, column, 'a number above zero') : value;
}

/** "23/12/24 15:18:12" or "23/12/2024": the day, and the time when there is one. */
export function dateCell(row: CsvRow, column: string): { day: string; time: string | null } {
  const match = /^(\d{2})\/(\d{2})\/(\d{2}|\d{4})(?: (\d{2}:\d{2})(:\d{2})?)?$/.exec(
    row.cell(column),
  );
  const [, date = '', month = '', year = '', clock, seconds] = match ?? [];
  const day = `${year.length === 2 ? `20${year}` : year}-${month}-${date}`;
  if (!isIsoDay(day) || (clock !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(clock))) {
    return wrong(row, column, 'a date such as 23/12/2024');
  }
  return { day, time: clock === undefined ? null : `${clock}${seconds ?? ':00'}` };
}

/**
 * Makes a ref for each row of a file. Rows that are the same in every part are numbered, so two
 * equal orders on one day both count, and the same file read again gives the same refs.
 */
export function refMaker(): (...parts: readonly (string | number)[]) => string {
  const seen = new Map<string, number>();
  return (...parts) => {
    const base = parts.join('|');
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return count === 1 ? base : `${base}#${count}`;
  };
}
