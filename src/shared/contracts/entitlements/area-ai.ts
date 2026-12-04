import { type EntitlementDef, limit } from './kinds.ts';

/** Pass assistant credits a month (1 credit = US$0.01 of model cost). Finite on every plan, legacy included. */
export const AREA_AI = {
  'ai.credits': limit([40, 150, 400, 1000, 2000, 3000, 1000, 100, 200]),
} as const satisfies Record<string, EntitlementDef>;
