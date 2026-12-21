import { londonDay } from '@finance/core';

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
