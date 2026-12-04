import { type EntitlementDef, flag, limit } from './kinds.ts';

export const AREA_MESSAGES = {
  'messages.perDay': limit([1, 5, 10, 25, 50, null, null, 0, 10]),
  'messages.scheduled': flag([0, 1, 1, 1, 1, 1, 1, 0, 1]),
  'messages.rules': limit([0, 3, 10, 25, 50, null, null, 0, 3]),
} as const satisfies Record<string, EntitlementDef>;
