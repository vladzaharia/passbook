import type { SqlValue } from '../../platform/db.ts';
import { all, batch, stmt } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { RevokedJob } from './repo-sessions-read.ts';

type Db = D1Database;

/** Whose access to end in one org: one person, or the org sign-on people of the org (of one email domain, if given). */
export type OrgSsoScope = { userId: string } | { domain?: string };

// Until R2b2 adds linked identities (org_sso_identities), a person's domain is that of their primary email.
function usersOf(orgId: string, scope: OrgSsoScope): { sql: string; params: SqlValue[] } {
  if ('userId' in scope) return { sql: 'SELECT ?', params: [scope.userId] };
  return {
    sql: `SELECT user_id FROM sessions WHERE amr = 'org_sso' AND scope_org_id = ?${
      scope.domain ? ' AND user_id IN (SELECT id FROM users WHERE lower(primary_email) LIKE ?)' : ''
    }`,
    params: scope.domain ? [orgId, `%@${scope.domain}`] : [orgId],
  };
}

/**
 * Ends the access of people through one org in a single batch: the live tag jobs of their staff-link scanners there
 * (selected by subquery, so a job created meanwhile is ended too, each with its audit row), the sign-in of their
 * staff rows there, their staff-link scanners and last their org sign-on sessions scoped to it (the Workbench member
 * tokens that prove through those rows end with them; the people are read from the sessions, so they go last).
 * Polaris ID rows and other orgs stay. Returns the count and the jobs ended, for the caller to ring after the commit.
 */
export async function revokeOrgSsoRows(
  ctx: ServiceContext,
  orgId: string,
  scope: OrgSsoScope,
  now: number,
): Promise<{ count: number; jobs: RevokedJob[] }> {
  const db = ctx.env.DB;
  const who = usersOf(orgId, scope);
  const devices = `SELECT scanner_id FROM scanning_devices WHERE org_id = ? AND staff_user_id IN (${who.sql})`;
  const pin: SqlValue[] = [orgId, ...who.params];
  const results = await batch(db, [
    stmt(
      db,
      `INSERT INTO audit_log (at, org_id, actor_type, actor_id, action, target_type, target_id, request_id, detail)
       SELECT ?, j.org_id, 'system', NULL, 'tag.job.cancelled', 'tag_job', j.id, ?,
         json_object('jobId', j.id, 'scannerId', j.scanner_id, 'kind', j.kind, 'reason', 'DEVICE_REVOKED')
       FROM nfc_tag_jobs j WHERE j.state IN ('pending', 'active') AND j.scanner_id IN (${devices})`,
      [now, ctx.requestId, ...pin],
    ),
    stmt(
      db,
      `UPDATE nfc_tag_jobs SET state = 'cancelled', ended_at = ?, ended_by = 'system', error_code = 'DEVICE_REVOKED'
       WHERE state IN ('pending', 'active') AND scanner_id IN (${devices})`,
      [now, ...pin],
    ),
    stmt(
      db,
      `UPDATE scan_staff SET auth_bump = auth_bump + 1 WHERE org_id = ? AND user_id IN (${who.sql})`,
      pin,
    ),
    stmt(
      db,
      `UPDATE scanners SET revoked_at = ?, revoked_reason = 'staff_link_ended'
       WHERE revoked_at IS NULL AND id IN (${devices})`,
      [now, ...pin],
    ),
    stmt(
      db,
      `UPDATE sessions SET revoked_at = ?
       WHERE amr = 'org_sso' AND scope_org_id = ? AND revoked_at IS NULL AND user_id IN (${who.sql})`,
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
       AND scanner_id IN (${devices})`,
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
  return { count: results[4]?.meta.changes ?? 0, jobs };
}

/** One person's access through one org (see `revokeOrgSsoRows`). */
export const revokeOrgSsoSessionRows = (
  ctx: ServiceContext,
  userId: string,
  orgId: string,
  now: number,
) => revokeOrgSsoRows(ctx, orgId, { userId }, now);

/** People with org sign-on sessions in an org (of one email domain, if given), live or ended. */
export const orgSsoUserIds = (db: Db, orgId: string, domain?: string) => {
  const who = usersOf(orgId, domain ? { domain } : {});
  return all<{ user_id: string }>(db, `SELECT DISTINCT user_id FROM (${who.sql})`, who.params).then(
    (r) => r.map((x) => x.user_id),
  );
};

/** Org sign-on sessions, for a batch: of one org, or of one email domain in it. */
export const revokeOrgSsoSessionsStmt = (db: Db, orgId: string, now: number) =>
  stmt(
    db,
    "UPDATE sessions SET revoked_at = ? WHERE amr = 'org_sso' AND scope_org_id = ? AND revoked_at IS NULL",
    [now, orgId],
  );

export const revokeOrgSsoDomainSessionsStmt = (
  db: Db,
  orgId: string,
  domain: string,
  now: number,
) =>
  stmt(
    db,
    `UPDATE sessions SET revoked_at = ?
     WHERE amr = 'org_sso' AND scope_org_id = ? AND revoked_at IS NULL
       AND user_id IN (SELECT id FROM users WHERE lower(primary_email) LIKE ?)`,
    [now, orgId, `%@${domain}`],
  );
