import { type EntitlementDef, flag, level, limit } from './kinds.ts';

export const AREA_API = {
  api: level(
    ['off', 'read', 'full'],
    ['full', 'full', 'full', 'full', 'full', 'full', 'full', 'full', 'full'],
  ),
  'api.rateTier': level(
    ['t60', 't120', 't600', 't3000', 't6000', 't12000'],
    ['t60', 't120', 't600', 't3000', 't6000', 't12000', 't12000', 't600', 't600'],
  ),
  'api.orgRate': level(
    ['t120', 't240', 't1200', 't6000', 't12000'],
    ['t120', 't240', 't1200', 't6000', 't12000', 't12000', 't12000', 't1200', 't1200'],
  ),
  'api.keys': limit([2, 2, 5, 12, 30, null, null, 3, 3]),
  'api.ipAllow': flag([0, 0, 0, 1, 1, 1, 1, 0, 0]),
  webhooks: flag([1, 1, 1, 1, 1, 1, 1, 1, 1]),
  'webhooks.endpoints': limit([1, 2, 4, 15, 40, null, null, 3, 2]),
} as const satisfies Record<string, EntitlementDef>;
