import { type EntitlementDef, flag, limit } from './kinds.ts';

export const AREA_PASSES = {
  print: flag([0, 1, 1, 1, 1, 1, 1, 0, 1]),
  'passes.locations': flag([0, 1, 1, 1, 1, 1, 1, 0, 1]),
  'passes.beacons': flag([0, 0, 0, 1, 1, 1, 1, 0, 0]),
  'passes.rolling': flag([0, 0, 1, 1, 1, 1, 1, 0, 0]),
  'join.perDay': limit([10, 150, 1500, 3000, 7500, null, null, 0, 150]),
  'passes.changesPerDay': limit([1, 3, 8, 20, 50, null, null, 10, 8]),
  'passes.live': limit([50, null, null, null, null, null, null, 0, 1000]),
  'passes.test': limit([50, 100, 250, 500, 1000, null, null, 500, 100]),
  'passes.issuedPerMonth': limit([150, null, null, null, null, null, null, 150, 500]),
  'email.perMonth': limit([100, null, null, null, null, null, null, 100, 500]),
  'passes.issuePaused': flag([0, 0, 0, 0, 0, 0, 0, 0, 0]),
} as const satisfies Record<string, EntitlementDef>;
