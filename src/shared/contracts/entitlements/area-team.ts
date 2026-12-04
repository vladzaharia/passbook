import { type EntitlementDef, flag, limit } from './kinds.ts';

/** Roles outside the basic set (org admin, pass operator, read only); assigning one needs `roles.advanced`. */
export const ADVANCED_ORG_ROLES: readonly string[] = [
  'integration_admin',
  'template_author',
  'template_reviewer',
  'template_publisher',
];

export const AREA_TEAM = {
  members: limit([2, 5, 8, 40, 250, null, null, 1, 1]),
  'members.developers': limit([1, 2, 3, 8, 25, null, null, 0, 0]),
  'roles.advanced': flag([0, 0, 0, 1, 1, 1, 1, 0, 0]),
} as const satisfies Record<string, EntitlementDef>;
