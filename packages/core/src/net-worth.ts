import type { WorthPoint } from './api/index';
import type { ValueOnDay } from './growth';

/**
 * What everything together was worth on each day one of the values changed. `accounts` holds the
 * values of each account. An account counts from its first value on, and keeps its last one until
 * the next. A value below zero, such as a mortgage or an overdraft, is owed.
 *
 * With `from`, the first point is that day, when something had a value by then.
 */
export function netWorthOf(
  accounts: readonly (readonly ValueOnDay[])[],
  from: string | null = null,
): WorthPoint[] {
  const changes = new Map<string, { account: number; value: number }[]>();
  accounts.forEach((values, account) => {
    for (const { date, value } of values) {
      const day = changes.get(date) ?? [];
      day.push({ account, value });
      changes.set(date, day);
    }
  });
  const now = accounts.map(() => 0);
  const pointOn = (date: string): WorthPoint => ({
    date,
    owned: now.reduce((sum, value) => sum + Math.max(0, value), 0),
    owed: now.reduce((sum, value) => sum + Math.max(0, -value), 0),
  });
  const points: WorthPoint[] = [];
  for (const date of [...changes.keys()].sort()) {
    for (const { account, value } of changes.get(date) ?? []) now[account] = value;
    if (from !== null && date <= from) points[0] = pointOn(from);
    else points.push(pointOn(date));
  }
  return points;
}
