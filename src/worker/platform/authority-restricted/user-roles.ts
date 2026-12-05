import type { RestrictedEntries } from './types.ts';

export const ADMIN_ROLE_DROP = 'platform.user.admin_role_drop';
export const ADMIN_ROLE_DROP_JOB = 'platform.job.idp.admin_role_drop';

/**
 * `last_roles` is a cached copy of the last sign-in's roles: a platform grant edits it only to drop the admin role of
 * a revoked admin, and then sets no other column of the row.
 */
export const userRolesRestricted: RestrictedEntries = {
  columns: { users: { last_roles: [ADMIN_ROLE_DROP, ADMIN_ROLE_DROP_JOB] } },
  onlyColumns: {
    [ADMIN_ROLE_DROP]: { users: ['last_roles'] },
    [ADMIN_ROLE_DROP_JOB]: { users: ['last_roles'] },
  },
};
