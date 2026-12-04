import { type EntitlementDef, flag, limit } from './kinds.ts';

export const AREA_IDENTITY = {
  'identity.own': flag([0, 0, 0, 1, 1, 1, 1, 0, 0]),
  'identity.managed': limit([0, 0, 0, 0, 3, null, null, 0, 0]),
} as const satisfies Record<string, EntitlementDef>;
