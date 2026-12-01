import { describe, expect, it } from 'vitest';
import { sunsetWarnings } from './changelog-sunset.ts';

const v = (date: string, sunset: string) => ({
  date,
  summary: 's',
  migration: 'm',
  sunset,
});

describe('sunsetWarnings', () => {
  const versions = { versions: [v('2026-11-20', '2026-12-20'), v('2026-11-22', '2026-12-22')] };
  const files = (d: string) => (d === '2026-11-20' ? ['src/a.ts'] : []);
  it('is quiet until the sunset day has ended in Los Angeles', () => {
    expect(sunsetWarnings(versions, new Date('2026-12-21T07:59:59Z'), files)).toEqual([]);
  });
  it('names the branch and the files that still call the gate', () => {
    expect(sunsetWarnings(versions, new Date('2026-12-21T08:00:00Z'), files)).toEqual([
      'sunset passed on 2026-12-20: delete the pre-2026-11-20 branch in src/a.ts',
    ]);
    expect(sunsetWarnings(versions, new Date('2026-12-23T08:00:00Z'), files)).toHaveLength(2);
  });
});
