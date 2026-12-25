import { describe, expect, it } from 'vitest';
import { addDays, isIsoDay, londonDay, londonInstant } from '../src/index';

describe('isIsoDay', () => {
  it('takes real days only', () => {
    expect(isIsoDay('2028-02-29')).toBe(true);
    expect(isIsoDay('2027-02-29')).toBe(false);
    expect(isIsoDay('2027-2-9')).toBe(false);
    expect(isIsoDay('0027-02-09')).toBe(false);
  });
});

describe('londonDay', () => {
  it('is the day in London, an hour ahead of UTC in summer', () => {
    // The last minutes of the tax year in London and the first of the next one.
    expect(londonDay(new Date('2027-04-05T22:59:00Z'))).toBe('2027-04-05');
    expect(londonDay(new Date('2027-04-05T23:00:00Z'))).toBe('2027-04-06');
    expect(londonDay(new Date('2027-01-05T23:30:00Z'))).toBe('2027-01-05');
  });

  it('agrees with the calendar of the time zone at every hour of a year', () => {
    const calendar = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' });
    for (let hour = 0; hour < 366 * 24; hour += 1) {
      const instant = new Date(Date.UTC(2026, 0, 1, hour, 59, 59, 999));
      expect(londonDay(instant)).toBe(calendar.format(instant));
    }
  });
});

describe('londonInstant', () => {
  it('reads a London clock in winter and in summer', () => {
    expect(londonInstant('2026-01-15', '15:18:12').toISOString()).toBe('2026-01-15T15:18:12.000Z');
    expect(londonInstant('2026-07-15', '15:18:12').toISOString()).toBe('2026-07-15T14:18:12.000Z');
    expect(londonInstant('2026-07-15', '00:30:00').toISOString()).toBe('2026-07-14T23:30:00.000Z');
  });
});

it('adds days over the end of a month and a year', () => {
  expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
});
