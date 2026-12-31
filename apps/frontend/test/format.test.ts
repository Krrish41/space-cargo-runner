import { describe, expect, it } from 'vitest';
import { pilotName, seasonNow } from '../src/lib/format';

describe('the season the page works out itself', () => {
  it('is the month in UTC, whatever the clock on the wall says', () => {
    // In India it is already January at this moment.
    expect(seasonNow(Date.parse('2027-01-01T05:29:59+05:30'))).toEqual({ id: 202612, secondsLeft: 1 });
    expect(seasonNow(Date.parse('2027-01-01T05:30:00+05:30'))).toEqual({ id: 202701, secondsLeft: 31 * 86_400 });
  });
});

describe('the name of a pilot', () => {
  it('is short if the server made it up, and never changed if somebody chose it', () => {
    expect(pilotName('guest_1f0a22bc')).toBe('Guest 22bc');
    expect(pilotName('guest_1787981655646')).toBe('Guest 5646');
    for (const chosen of ['Krrish', 'guest_star', 'guest_12345', 'my guest_1f0a22bc']) expect(pilotName(chosen)).toBe(chosen);
  });
});
