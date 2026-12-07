import { batch, stmt } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { liveJobsOfStaffLink, type RevokedJob, rawJobCancels } from './repo-sessions.ts';

/**
 * Ends one person's access through one org in a single batch: their org sign-on sessions scoped to it (the
 * Workbench member tokens that prove through those rows end with them), the sign-in of their staff rows there,
 * their staff-link scanners there and those scanners' live tag jobs. Polaris ID rows and other orgs stay.
 * Returns the count and the jobs ended, for the caller to ring after the commit.
 */
export async function revokeOrgSsoSessionRows(
  ctx: ServiceContext,
  userId: string,
  orgId: string,
  now: number,
): Promise<{ count: number; jobs: RevokedJob[] }> {
  const db = ctx.env.DB;
  const jobs = await liveJobsOfStaffLink(db, userId, orgId);
  const [revoked] = await batch(db, [
    stmt(
      db,
      `UPDATE sessions SET revoked_at = ?
       WHERE user_id = ? AND amr = 'org_sso' AND scope_org_id = ? AND revoked_at IS NULL`,
      [now, userId, orgId],
    ),
    stmt(db, 'UPDATE scan_staff SET auth_bump = auth_bump + 1 WHERE user_id = ? AND org_id = ?', [
      userId,
      orgId,
    ]),
    stmt(
      db,
      `UPDATE scanners SET revoked_at = ?, revoked_reason = 'staff_link_ended'
       WHERE revoked_at IS NULL AND id IN (
         SELECT scanner_id FROM scanning_devices WHERE staff_user_id = ? AND org_id = ?)`,
      [now, userId, orgId],
    ),
    ...rawJobCancels(db, ctx, jobs, 'DEVICE_REVOKED', now),
  ]);
  return { count: revoked?.meta.changes ?? 0, jobs };
}
