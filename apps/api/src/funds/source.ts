import type { CompanySector, FundLine, FundList } from '@finance/core';
import { ownEntry } from '@finance/core';
import type { ReadContext } from '../providers/types';

/** What reading a manager's public site needs. */
export type FundContext = Pick<ReadContext, 'fetch' | 'signal'>;

/** A fund manager that publishes what its funds hold. Every method throws `ConnectorError`. */
export interface FundManager {
  /**
   * What the fund holds. Null: the manager has no such fund, or publishes no usable list of it.
   * One manager may be asked for many funds: it reads its list of funds once.
   */
  read(isin: string): Promise<FundList | null>;
}

/** Managers and index families name the same eleven sectors in two ways. */
const SECTOR_WORDS: Readonly<Record<string, CompanySector>> = {
  'Information Technology': 'technology',
  Financials: 'financials',
  'Health Care': 'health',
  'Consumer Discretionary': 'discretionary',
  Communication: 'communication',
  'Communication Services': 'communication',
  Industrials: 'industrials',
  'Consumer Staples': 'staples',
  Energy: 'energy',
  Utilities: 'utilities',
  Materials: 'materials',
  'Real Estate': 'property',
};
export const sectorOf = (word: string | null | undefined): CompanySector | null =>
  ownEntry(SECTOR_WORDS, word ?? '') ?? null;

const names = new Intl.DisplayNames('en', { type: 'region', fallback: 'none' });
const LETTERS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
/** Countries by their English name, and by the names that differ from it. */
const CODES = new Map<string, string>([
  ...LETTERS.flatMap((a) =>
    LETTERS.flatMap((b): [string, string][] => {
      const code = a + b;
      // An old code, such as DD, has the name of today's country.
      const isCurrent = new Intl.Locale(`und-${code}`).region === code;
      const name = isCurrent ? names.of(code) : undefined;
      return name === undefined ? [] : [[name, code]];
    }),
  ),
  ['Korea (South)', 'KR'],
  ['Hong Kong', 'HK'],
  ['Macau', 'MO'],
  ['Turkey', 'TR'],
  ['Czech Republic', 'CZ'],
  ['Slovak Republic', 'SK'],
  ['Russian Federation', 'RU'],
  ['Croatia (Hrvatska)', 'HR'],
]);
const NO_COUNTRY: ReadonlySet<string> = new Set(['EU', 'EZ', 'UN', 'XA', 'XB', 'ZZ']);
const known = new Set([...CODES.values()].filter((code) => !NO_COUNTRY.has(code)));

/** Two letters for a country's name or code; null for what is not a country. */
export function countryOf(word: string | null | undefined): string | null {
  const code = CODES.get(word ?? '') ?? word ?? '';
  return known.has(code) ? code : null;
}

/** A JSON number as decimal text. */
export const weightOf = (percent: number): string => percent.toFixed(8);

const TOO_MUCH = 110;
/**
 * A fund that follows its index through a swap also lists the shares it holds as security, which
 * have nothing to do with the index. Its weights add up to far more than the fund.
 */
export const isSwap = (lines: readonly FundLine[]): boolean =>
  lines.reduce((sum, line) => sum + Number(line.weight), 0) > TOO_MUCH;
