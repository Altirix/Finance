/*
 * A UK tax year runs from 6 April to 5 April and is named by the calendar year it starts in: 2026
 * is 2026-27.
 */

export const taxYearOf = (day: string): number =>
  Number(day.slice(0, 4)) - (day.slice(5) < '04-06' ? 1 : 0);
/** "2026-27". */
export const taxYearName = (year: number): string =>
  `${year}-${String((year + 1) % 100).padStart(2, '0')}`;
