import { useMemo } from 'react';
import type { ScanCounts } from '../../../../shared/contracts/scan.ts';
import { OPERATOR_COPY } from '../../../../shared/copy/scan-operator.ts';
import type { InsidePlace } from '../../inside/inside-types.ts';
import type { useInside } from '../../inside/use-inside.ts';
import { inNowOf } from '../workspace/session-state.ts';

export type Zone = InsidePlace & { full: boolean };

const zoneOf = (place: InsidePlace): Zone => ({
  ...place,
  full: place.capacity !== null && place.inNow >= place.capacity,
});

/**
 * The places and their counts that the floor cards and the Who's in chips both show. A Desk reads
 * them from Who's in; any other scanner has its own place's count only (`own`).
 */
export function zonesOf(places: readonly InsidePlace[], own: ScanCounts | null): Zone[] {
  if (!own) return places.map(zoneOf);
  const count = inNowOf(own);
  if (!count) return [];
  return [
    zoneOf({
      place: 'own',
      name: own.place?.name ?? OPERATOR_COPY.floor.inNow,
      inNow: count.count,
      capacity: count.capacity,
      rev: 0,
    }),
  ];
}

/** `own` is the scanner's counts when it is not a Desk; a Desk passes null and reads Who's in. */
export function useZones(inside: ReturnType<typeof useInside>, own: ScanCounts | null): Zone[] {
  const places = inside.state.places;
  return useMemo(() => zonesOf(places, own), [places, own]);
}
