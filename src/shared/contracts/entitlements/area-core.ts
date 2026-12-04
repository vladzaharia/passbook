import { BOARDING, block, type EntitlementDef, flag, limit, NONE } from './kinds.ts';

export const AREA_CORE = {
  templates: limit([2, 5, 10, 100, 500, null, null, 10, 25]),
  'templates.uploads': flag([0, 0, 1, 1, 1, 1, 1, 0, 1]),
  'templates.stylesBlocked': block([BOARDING, NONE, NONE, NONE, NONE, NONE, NONE, NONE, NONE]),
  'wallet.google': flag([1, 1, 1, 1, 1, 1, 1, 0, 1]),
  'wallet.samsung': flag([0, 0, 1, 1, 1, 1, 1, 0, 1]),
  'email.perDay': limit([35, 1700, 5000, 10000, 50000, null, null, 100, 1700]),
} as const satisfies Record<string, EntitlementDef>;
