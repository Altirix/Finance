import { HOME_TIME_ZONE, londonDay } from '@finance/core';

const DAY = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

export const today = (): string => londonDay(new Date());

/** "21 Dec 2026", or "Today". */
export const dayText = (day: string): string =>
  day === today() ? 'Today' : DAY.format(new Date(`${day}T00:00:00Z`));

const MONTH = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  month: 'short',
  year: 'numeric',
});

/** "2026-12" as "Dec 2026". */
export const monthText = (month: string): string => MONTH.format(new Date(`${month}-01T00:00:00Z`));

const TIME = new Intl.DateTimeFormat('en-GB', {
  timeZone: HOME_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
});

/** "21 Dec 2026, 23:30", or "Today, 23:30": an instant in UK time. */
export function timeText(instant: string): string {
  const at = new Date(instant);
  return `${dayText(londonDay(at))}, ${TIME.format(at)}`;
}
