import { all, batch, stmt } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { RevokedJob } from './repo-sessions.ts';

const STAFF_DEVICES =
  'SELECT scanner_id FROM scanning_devices WHERE staff_user_id = ? AND org_id = ?';

/**
 * Ends one person's access through one org in a single batch: the live tag jobs of their staff-link scanners there
 * (selected by subquery, so a job created meanwhile is ended too, each with its audit row), their org sign-on
 * sessions scoped to it (the Workbench member tokens that prove through those rows end with them), the sign-in of
 * their staff rows there and their staff-link scanners. Polaris ID rows and other orgs stay. Returns the count and
 * the jobs ended, for the caller to ring after the commit.
 */
export async function revokeOrgSsoSessionRows(
  ctx: ServiceContext,
  userId: string,
  orgId: string,
  now: number,
): Promise<{ count: number; jobs: RevokedJob[] }> {
  const db = ctx.env.DB;
  const pin = [userId, orgId];
  const [, , revoked] = await batch(db, [
    stmt(
      db,
      `INSERT INTO audit_log (at, org_id, actor_type, actor_id, action, target_type, target_id, request_id, detail)
       SELECT ?, j.org_id, 'system', NULL, 'tag.job.cancelled', 'tag_job', j.id, ?,
         json_object('jobId', j.id, 'scannerId', j.scanner_id, 'kind', j.kind, 'reason', 'DEVICE_REVOKED')
       FROM nfc_tag_jobs j WHERE j.state IN ('pending', 'active') AND j.scanner_id IN (${STAFF_DEVICES})`,
      [now, ctx.requestId, ...pin],
    ),
    stmt(
      db,
      `UPDATE nfc_tag_jobs SET state = 'cancelled', ended_at = ?, ended_by = 'system', error_code = 'DEVICE_REVOKED'
       WHERE state IN ('pending', 'active') AND scanner_id IN (${STAFF_DEVICES})`,
      [now, ...pin],
    ),
    stmt(
      db,
      `UPDATE sessions SET revoked_at = ?
       WHERE user_id = ? AND amr = 'org_sso' AND scope_org_id = ? AND revoked_at IS NULL`,
      [now, ...pin],
    ),
    stmt(
      db,
      'UPDATE scan_staff SET auth_bump = auth_bump + 1 WHERE user_id = ? AND org_id = ?',
      pin,
    ),
    stmt(
      db,
      `UPDATE scanners SET revoked_at = ?, revoked_reason = 'staff_link_ended'
       WHERE revoked_at IS NULL AND id IN (${STAFF_DEVICES})`,
      [now, ...pin],
    ),
  ]);
  const rows = await all<{
    id: string;
    org_id: string;
    mode: RevokedJob['mode'];
    scanner_id: string;
    kind: RevokedJob['kind'];
    state: RevokedJob['state'];
  }>(
    db,
    `SELECT id, org_id, mode, scanner_id, kind, state FROM nfc_tag_jobs
     WHERE state = 'cancelled' AND ended_at = ? AND ended_by = 'system' AND error_code = 'DEVICE_REVOKED'
       AND scanner_id IN (${STAFF_DEVICES})`,
    [now, ...pin],
  );
  const jobs = rows.map((r) => ({
    id: r.id,
    orgId: r.org_id,
    mode: r.mode,
    scannerId: r.scanner_id,
    kind: r.kind,
    state: r.state,
  }));
  return { count: revoked?.meta.changes ?? 0, jobs };
}
