import type { AuthContext } from './auth-types.ts';
import { first } from './db.ts';
import { ForbiddenError } from './errors.ts';

/** The org id of the person's personal org (any status), or null. */
export async function ownPersonalOrgId(db: D1Database, userId: string): Promise<string | null> {
  const row = await first<{ id: string }>(db, 'SELECT id FROM orgs WHERE personal_user_id = ?1', [
    userId,
  ]);
  return row?.id ?? null;
}

/** Rows of a table with an `org_id` column, without those of personal organizations. */
export const NOT_PERSONAL_ORG_SQL =
  'org_id NOT IN (SELECT id FROM orgs WHERE personal_user_id IS NOT NULL)';

/**
 * An org-less (platform) API key reads no personal organization. A personal and an unknown
 * organization answer alike, so the key cannot tell that one exists. Other callers pass.
 */
export async function assertKeyMayReadOrg(
  db: D1Database,
  auth: AuthContext,
  orgId: string,
): Promise<void> {
  if (auth.kind !== 'api_key' || auth.orgId !== null) return;
  const row = await first<{ x: number }>(
    db,
    'SELECT 1 AS x FROM orgs WHERE id = ?1 AND personal_user_id IS NULL',
    [orgId],
  );
  if (!row)
    throw new ForbiddenError('The API key cannot access this organization.', 'ORG_FORBIDDEN');
}
