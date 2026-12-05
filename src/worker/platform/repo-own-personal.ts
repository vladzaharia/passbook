import type { AuthContext } from './auth-types.ts';
import { classifyD1Error, first } from './db.ts';
import { ForbiddenError, NotFoundError } from './errors.ts';
import type { ServiceContext } from './service-context.ts';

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

const keyRefused = () =>
  new ForbiddenError('The API key cannot access this organization.', 'ORG_FORBIDDEN');

/**
 * An org-less (platform) API key reads no personal organization. A personal and an unknown
 * organization answer alike (`refusal`, 403 `ORG_FORBIDDEN` unless the route answers 404), so the
 * key cannot tell that one exists. Other callers pass.
 */
export async function assertKeyMayReadOrg(
  ctx: Pick<ServiceContext, 'env' | 'log'>,
  auth: AuthContext | undefined,
  orgId: string,
  refusal: () => Error = keyRefused,
): Promise<void> {
  if (auth?.kind !== 'api_key' || auth.orgId !== null) return;
  let row: { x: number } | null;
  try {
    row = await first<{ x: number }>(
      ctx.env.DB,
      'SELECT 1 AS x FROM orgs WHERE id = ?1 AND personal_user_id IS NULL',
      [orgId],
    );
  } catch (error) {
    ctx.log.error('org.key_read_check_failed', {
      orgId,
      code: 'KEY_READ_CHECK_FAILED',
      kind: classifyD1Error(error)?.kind ?? 'unclassified',
    });
    throw error;
  }
  if (!row) throw refusal();
}

/** The refusal of a route that answers an unseen organization with 404, for a key. */
export const keyOrgNotFound = () => new NotFoundError('Organization not found.', 'ORG_NOT_FOUND');
