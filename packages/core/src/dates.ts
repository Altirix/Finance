/*
 * Days are ISO text ("2026-04-06") in UK time: a UK tax year starts at midnight in London, so the
 * day of a payment is the London day, not the UTC one.
 */

export const HOME_TIME_ZONE = 'Europe/London';

/** A real calendar day from 1900 on, written YYYY-MM-DD. */
export function isIsoDay(text: string): boolean {
  if (!/^(19|20|21)\d{2}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text;
}

const LONDON_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: HOME_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** The London day of an instant. */
export function londonDay(instant: Date): string {
  return LONDON_DAY.format(instant);
}

const DAY_MS = 86_400_000;

/** Whole days from one day to a later one; below zero when `to` is earlier. */
export const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

/** The same day some months earlier. A month without that day gives its last one. */
export function monthsBefore(day: string, months: number): string {
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number);
  const first = new Date(Date.UTC(year, month - 1 - months, 1));
  const lastDate = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0),
  ).getUTCDate();
  first.setUTCDate(Math.min(date, lastDate));
  return first.toISOString().slice(0, 10);
}
