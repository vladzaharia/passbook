import { describe, expect, it } from 'vitest';
import { namedDayKey } from './repo-pin-tag.ts';
import { assertNamedDayRows, PIN_MISSES_PER_STAFF_DAY } from './staff-pin-day.ts';

const ctx = { clock: { now: () => 1_000 } } as Parameters<typeof assertNamedDayRows>[0];

describe('named PIN day counters are per mode', () => {
  const spent = [{ key: namedDayKey('p1', 'test'), count: PIN_MISSES_PER_STAFF_DAY }];

  it('a Test day spent does not lock the same person in Live', () => {
    expect(() => assertNamedDayRows(ctx, spent, 'dev', 'p1', 'live')).not.toThrow();
  });

  it('locks the person in the mode that spent it', () => {
    expect(() => assertNamedDayRows(ctx, spent, 'dev', 'p1', 'test')).toThrow();
  });
});
