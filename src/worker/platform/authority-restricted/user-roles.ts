import type { RestrictedEntries } from './types.ts';

/** `last_roles` is a cached copy of the last sign-in's roles: a platform grant edits it only to drop the admin role of a revoked admin. */
export const userRolesRestricted: RestrictedEntries = {
  columns: { users: { last_roles: ['platform.user.admin_role_drop'] } },
};
