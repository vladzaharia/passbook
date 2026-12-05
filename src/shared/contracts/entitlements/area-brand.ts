import { type EntitlementDef, flag, level, limit } from './kinds.ts';

export const AREA_BRAND = {
  'brand.mark': level(
    ['none', 'quiet', 'full'],
    ['full', 'quiet', 'quiet', 'none', 'none', 'none', 'none', 'full', 'quiet'],
  ),
  /** LiveCode in the org's own colours (Pop treatment) instead of Foil Run. */
  'brand.liveCode': flag([0, 0, 0, 1, 1, 1, 1, 0, 0]),
  domains: limit([0, 0, 0, 1, 3, null, null, 0, 0]),
} as const satisfies Record<string, EntitlementDef>;
