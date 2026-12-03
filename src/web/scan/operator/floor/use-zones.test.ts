import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ScanCounts } from '../../../../shared/contracts/scan.ts';
import type { InsidePlace } from '../../inside/inside-types.ts';
import type { useInside } from '../../inside/use-inside.ts';
import { fixtureCounts } from '../../machine/fixture-data.test-support.ts';
import { useZones, zonesOf } from './use-zones.ts';

const PLACES: InsidePlace[] = [
  { place: 'gym', name: 'Gym floor', inNow: 3, capacity: 10, rev: 1 },
  { place: 'pool', name: 'Pool', inNow: 24, capacity: 24, rev: 1 },
  { place: 'sauna', name: 'Sauna', inNow: 2, capacity: null, rev: 1 },
];

const insideOf = (places: InsidePlace[]) =>
  ({ state: { places } }) as unknown as ReturnType<typeof useInside>;

describe('zonesOf', () => {
  it('marks a place full at its capacity, never without one', () => {
    expect(zonesOf(PLACES, null).map((z) => [z.place, z.full])).toEqual([
      ['gym', false],
      ['pool', true],
      ['sauna', false],
    ]);
  });

  it('gives a scanner that is not a Desk its own place only', () => {
    const own: ScanCounts = {
      ...fixtureCounts(),
      place: { name: 'Northside Gym', inNow: 60, capacity: 60 },
    };
    expect(zonesOf(PLACES, own)).toEqual([
      { place: 'own', name: 'Northside Gym', inNow: 60, capacity: 60, rev: 0, full: true },
    ]);
  });
});

describe('useZones', () => {
  it('reads the places Who is in reads, and keeps the same list while they stand', () => {
    const inside = insideOf(PLACES);
    const { result, rerender } = renderHook(() => useZones(inside, null));
    const first = result.current;
    expect(first.map((z) => z.name)).toEqual(['Gym floor', 'Pool', 'Sauna']);
    rerender();
    expect(result.current).toBe(first);
  });
});
