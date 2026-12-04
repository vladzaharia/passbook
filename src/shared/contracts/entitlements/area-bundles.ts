import { type EntitlementDef, flag } from './kinds.ts';

export const AREA_BUNDLES = {
  bundles: flag([0, 0, 1, 1, 1, 1, 1, 0, 1]),
} as const satisfies Record<string, EntitlementDef>;
