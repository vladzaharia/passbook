import { describe, expect, it } from 'vitest';
import type { SessionHours } from './contracts/scanning-sessions.ts';
import { formatOpens, nextOpening, opensLine } from './next-open.ts';

const LA = 'America/Los_Angeles';
const weekdays: SessionHours = {
  mon: ['09:00-17:00'],
  tue: ['09:00-17:00'],
  wed: ['09:00-17:00'],
  thu: ['09:00-17:00'],
  fri: ['09:00-17:00'],
};

describe('next opening', () => {
  it('is none for always-open hours and while open', () => {
    expect(nextOpening(null, LA, Date.UTC(2026, 2, 9, 20))).toBeNull();
    expect(nextOpening(weekdays, LA, Date.UTC(2026, 2, 9, 20))).toBeNull();
  });

  it('crosses a day boundary on the zone clock, not the device clock', () => {
    // Mon 17:30 PDT; Tue 09:00 PDT is 16:00Z.
    const now = Date.UTC(2026, 2, 10, 0, 30);
    const at = nextOpening(weekdays, LA, now);
    expect(at).toBe(Date.UTC(2026, 2, 10, 16));
    expect(formatOpens(at as number, now, LA)).toBe('Tue, 9:00 AM');
    // The same instant is Tue 09:30 in Tokyo, already open there.
    expect(nextOpening(weekdays, 'Asia/Tokyo', now)).toBeNull();
  });

  it('says only the time when it opens later today', () => {
    const now = Date.UTC(2026, 2, 9, 15); // Mon 08:00 PDT
    const at = nextOpening(weekdays, LA, now);
    expect(at).toBe(Date.UTC(2026, 2, 9, 16));
    expect(formatOpens(at as number, now, LA)).toBe('9:00 AM');
  });

  it('follows a DST change: Monday 09:00 is PDT after the clocks go forward', () => {
    const now = Date.UTC(2026, 2, 8, 4); // Sat 20:00 PST
    const at = nextOpening(weekdays, LA, now);
    expect(at).toBe(Date.UTC(2026, 2, 9, 16));
    expect(formatOpens(at as number, now, LA)).toBe('Mon, 9:00 AM');
  });

  it('words the closed line, or says nothing when no opening is due', () => {
    expect(opensLine(weekdays, LA, Date.UTC(2026, 2, 10, 0, 30))).toBe('Opens Tue, 9:00 AM');
    expect(opensLine(null, LA, Date.UTC(2026, 2, 10, 0, 30))).toBeNull();
  });
});
