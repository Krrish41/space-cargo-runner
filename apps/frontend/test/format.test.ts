import { describe, expect, it } from 'vitest';
import { seasonNow } from '../src/lib/format';

describe('the season the page works out itself', () => {
  it('is the month in UTC, whatever the clock on the wall says', () => {
    // In India it is already January at this moment.
    expect(seasonNow(Date.parse('2027-01-01T05:29:59+05:30'))).toEqual({ id: 202612, secondsLeft: 1 });
    expect(seasonNow(Date.parse('2027-01-01T05:30:00+05:30'))).toEqual({ id: 202701, secondsLeft: 31 * 86_400 });
  });
});
