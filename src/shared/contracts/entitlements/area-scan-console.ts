import { type EntitlementDef, flag, limit } from './kinds.ts';

export const AREA_SCAN_CONSOLE = {
  'scanning.devices': limit([1, 5, 10, 50, 100, null, null, 0, 2]),
  'scanning.staff': limit([1, 10, 30, 500, 2000, null, null, 0, 2]),
  'scanning.zones': limit([1, 3, 5, 25, 100, null, null, 0, 3]),
  'scanning.desk': flag([0, 0, 1, 1, 1, 1, 1, 0, 0]),
  'scanning.selfCheckIn': flag([0, 0, 1, 1, 1, 1, 1, 0, 0]),
  'scanning.kioskWalkIn': flag([0, 0, 0, 1, 1, 1, 1, 0, 0]),
} as const satisfies Record<string, EntitlementDef>;
