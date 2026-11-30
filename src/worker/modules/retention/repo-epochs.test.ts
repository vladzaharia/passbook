import { describe, expect, it } from 'vitest';
import { clampEpochDays, daysAt, epochWindows } from './repo-epochs.ts';

const bounds = { floor: 30, ceiling: 3650 };
const epochs = [
  { days: 730, fromMs: 0 },
  { days: 30, fromMs: 1000 },
];

describe('retention epochs', () => {
  it('clamps to the floor and the ceiling, and no limit to the ceiling', () => {
    expect(clampEpochDays(5, bounds)).toBe(30);
    expect(clampEpochDays(183, bounds)).toBe(183);
    expect(clampEpochDays(99_999, bounds)).toBe(3650);
    expect(clampEpochDays(null, bounds)).toBe(3650);
  });

  it('gives a row the days of the epoch it was created in', () => {
    expect(daysAt(epochs, 999)).toBe(730);
    expect(daysAt(epochs, 1000)).toBe(30);
    expect(daysAt(epochs, 5000)).toBe(30);
    expect(daysAt([{ days: 60, fromMs: 500 }], 10)).toBe(60);
    expect(daysAt([], 10)).toBeNull();
  });

  it('turns epochs into creation-time windows from the start of time', () => {
    expect(epochWindows(epochs)).toEqual([
      { from: 0, to: 1000, days: 730 },
      { from: 1000, to: null, days: 30 },
    ]);
  });
});
