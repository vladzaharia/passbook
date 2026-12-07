import { ORG_ADD_ONS } from '../org-membership.ts';
import { type EntitlementDef, flag, limit } from './kinds.ts';

/** Add-ons; assigning one needs `roles.advanced`. Levels (Admin, Manager, Issuer, Viewer) are base on every plan. */
export const ADVANCED_ORG_ROLES: readonly string[] = ORG_ADD_ONS;

export const AREA_TEAM = {
  members: limit([2, 5, 8, 40, 250, null, null, 1, 1]),
  'members.developers': limit([1, 2, 3, 8, 25, null, null, 0, 0]),
  'roles.advanced': flag([0, 0, 0, 1, 1, 1, 1, 0, 0]),
  'members.sync': flag([0, 0, 0, 0, 0, 1, 1, 0, 0]),
} as const satisfies Record<string, EntitlementDef>;
