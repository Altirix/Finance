import { describe, expect, it } from 'vitest';
import { isIsoDay, londonDay } from '../src/index';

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
});
