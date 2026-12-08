import type { Amr, Role } from '../../platform/auth.ts';
import type { SqlValue } from '../../platform/db.ts';
import { batch, first, run, stmt } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmtWhere } from '../audit/repo.ts';
import { endedOrgSsoJobs, type OrgSsoScope, orgSsoUserIds } from './repo-sessions-org-sso.ts';
import { liveJobsOfStaffLink, type RevokedJob, type SessionRow } from './repo-sessions-read.ts';

type Db = D1Database;

export { type OrgSsoScope, orgSsoUserIds } from './repo-sessions-org-sso.ts';
export type { RevokedJob, SessionRow } from './repo-sessions-read.ts';
export { listLiveSessions, listRecentSessions } from './repo-sessions-read.ts';
export const getSession = (db: Db, idHash: string) =>
  first<SessionRow>(
    db,
    `SELECT s.*, u.status AS user_status,
       CASE WHEN s.amr = 'magic_link' AND EXISTS (SELECT 1 FROM console_email_grace g WHERE g.user_id = s.user_id)
         THEN (SELECT CAST(json_extract(st.value, '$') AS INTEGER) FROM settings st
           WHERE st.scope = 'platform' AND st.key = 'auth.consoleEmailUntil') END AS console_until
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.id_hash = ?`,
    [idHash],
  );

export async function insertSession(
  db: Db,
  s: {
    idHash: string;
    userId: string;
    amr: Exclude<Amr, 'org_sso'>;
    authTime?: number | null;
    roles: string[];
    csrfSecret: string;
    now: number;
    idleExpiresAt: number;
    expiresAt: number;
    ipPrefix: string | null;
    userAgent: string | null;
    client?: 'web' | 'app';
  },
): Promise<void> {
  await run(
    db,
    `INSERT INTO sessions (id_hash, user_id, amr, auth_time, roles, csrf_secret, created_at, last_seen_at,
       idle_expires_at, expires_at, ip_prefix, user_agent, client)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      s.idHash,
      s.userId,
      s.amr,
      s.authTime ?? null,
      JSON.stringify(s.roles),
      s.csrfSecret,
      s.now,
      s.now,
      s.idleExpiresAt,
      s.expiresAt,
      s.ipPrefix,
      s.userAgent,
      s.client ?? 'web',
    ],
  );
}

/** Slides the idle window; never past the absolute expiry. */
export async function touchSession(
  db: Db,
  idHash: string,
  now: number,
  idleMs: number,
): Promise<void> {
  await run(
    db,
    `UPDATE sessions SET last_seen_at = ?, idle_expires_at = MIN(expires_at, ?)
     WHERE id_hash = ? AND revoked_at IS NULL`,
    [now, now + idleMs, idHash],
  );
}

export async function revokeSession(db: Db, idHash: string, now: number): Promise<boolean> {
  const { changes } = await run(
    db,
    'UPDATE sessions SET revoked_at = ? WHERE id_hash = ? AND revoked_at IS NULL',
    [now, idHash],
  );
  return changes > 0;
}

/**
 * Revokes a user's live sessions, optionally keeping one, and ends the sign-in of their linked staff rows
 * and revokes their staff-link scanners in the same batch (a staff sign-in outlives no sign-out everywhere). The
 * live tag jobs of those scanners end in that batch too (D15), with their audit rows. Returns the count and the
 * jobs ended, for the caller to ring after the commit.
 */
export async function revokeUserSessions(
  ctx: ServiceContext,
  userId: string,
  now: number,
  exceptIdHash?: string,
): Promise<{ count: number; jobs: RevokedJob[] }> {
  const db = ctx.env.DB;
  const jobs = await liveJobsOfStaffLink(db, userId);
  const [revoked] = await batch(db, [
    stmt(
      db,
      `UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL AND id_hash IS NOT ?`,
      [now, userId, exceptIdHash ?? null],
    ),
    stmt(db, 'UPDATE scan_staff SET auth_bump = auth_bump + 1 WHERE user_id = ?', [userId]),
    stmt(
      db,
      `UPDATE scanners SET revoked_at = ?, revoked_reason = 'staff_link_ended'
       WHERE revoked_at IS NULL AND id IN (SELECT scanner_id FROM scanning_devices WHERE staff_user_id = ?)`,
      [now, userId],
    ),
    ...rawJobCancels(db, ctx, jobs, 'DEVICE_REVOKED', now),
  ]);
  return { count: revoked?.meta.changes ?? 0, jobs };
}

/**
 * Revokes a user's live Polaris ID sessions whose roles include `role` (email-link and break-glass sessions stay).
 * Every Polaris ID session holds `user`, so that revokes them all. Returns the count.
 */
export async function revokeSessionsWithRole(
  db: Db,
  userId: string,
  role: Role,
  now: number,
): Promise<number> {
  const { changes } = await run(
    db,
    `UPDATE sessions SET revoked_at = ?
     WHERE user_id = ? AND amr = 'oidc' AND revoked_at IS NULL
       AND EXISTS (SELECT 1 FROM json_each(sessions.roles) WHERE value = ?)`,
    [now, userId, role],
  );
  return changes;
}

/** Ends a person's email-link sessions, keeping `exceptIdHash`: one statement, however many there are. */
export async function revokeMagicLinkSessions(
  db: Db,
  userId: string,
  now: number,
  exceptIdHash?: string,
): Promise<number> {
  const { changes } = await run(
    db,
    `UPDATE sessions SET revoked_at = ?
     WHERE user_id = ? AND amr = 'magic_link' AND revoked_at IS NULL AND id_hash IS NOT ?`,
    [now, userId, exceptIdHash ?? null],
  );
  return changes;
}

/**
 * The admin role was taken from this person: their `access_revision` moves, so every key they made as an admin
 * (`creator_access_revision`) ends, and stays ended if they are later given the role back.
 */
export const endAdminAccess = (db: Db, userId: string) =>
  run(db, 'UPDATE users SET access_revision = access_revision + 1 WHERE id = ?', [userId]);

/** Ends break-glass session rows (created before `before`, or all), so SQL-side liveness checks and Workbench tokens end with them. */
export async function revokeBreakglassSessions(
  db: D1Database,
  now: number,
  before = Number.MAX_SAFE_INTEGER,
): Promise<void> {
  await run(
    db,
    "UPDATE sessions SET revoked_at = ? WHERE amr = 'breakglass' AND revoked_at IS NULL AND created_at < ?",
    [now, before],
  );
}

/**
 * D15 for a raw batch that revokes devices outside a grant: each job's audit row (system actor) and its end, both
 * pinned to the state that was read, so a job that moved meanwhile gets neither.
 */
export function rawJobCancels(
  db: Db,
  ctx: ServiceContext,
  jobs: readonly RevokedJob[],
  reason: string,
  now: number,
): D1PreparedStatement[] {
  const live = 'EXISTS (SELECT 1 FROM nfc_tag_jobs WHERE id = ? AND state = ?)';
  return jobs.flatMap((job) => {
    const pin: SqlValue[] = [job.id, job.state];
    return [
      auditStmtWhere(
        db,
        ctx,
        {
          orgId: job.orgId,
          actorType: 'system',
          actorId: null,
          action: 'tag.job.cancelled',
          targetType: 'tag_job',
          targetId: job.id,
          detail: { jobId: job.id, scannerId: job.scannerId, kind: job.kind, reason },
        },
        live,
        pin,
      ),
      stmt(
        db,
        `UPDATE nfc_tag_jobs SET state = 'cancelled', ended_at = ?, ended_by = 'system', error_code = ?
         WHERE id = ? AND state = ?`,
        [now, reason, ...pin],
      ),
    ];
  });
}

/**
 * Ends every org sign-on session scoped to an org that is no longer active. For a state change whose grant cannot
 * write sessions: it runs right after that change commits, and does nothing while the org is active.
 */
export async function revokeOrgScopeSessions(
  ctx: ServiceContext,
  orgId: string,
  now: number,
): Promise<void> {
  await run(
    ctx.env.DB,
    `UPDATE sessions SET revoked_at = ?
     WHERE scope_org_id = ? AND revoked_at IS NULL
       AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = ? AND o.status <> 'active')`,
    [now, orgId, orgId],
  );
}

/**
 * Ends the access of people through one org in a single batch: the live tag jobs of their staff-link scanners there
 * (selected by subquery, so a job created meanwhile is ended too, each with its audit row), the sign-in of their
 * staff rows there, their staff-link scanners and last their org sign-on sessions scoped to it (the people are read
 * from the sessions, so those go last). Polaris ID rows and other orgs stay. Returns the count and the jobs ended,
 * for the caller to ring after the commit.
 */
export async function revokeOrgSsoRows(
  ctx: ServiceContext,
  orgId: string,
  scope: OrgSsoScope,
  now: number,
): Promise<{ count: number; jobs: RevokedJob[] }> {
  const db = ctx.env.DB;
  const people = JSON.stringify(
    'userId' in scope ? [scope.userId] : await orgSsoUserIds(db, orgId, scope.domain),
  );
  const pin: SqlValue[] = [orgId, people];
  const results = await batch(db, [
    stmt(
      db,
      `INSERT INTO audit_log (at, org_id, actor_type, actor_id, action, target_type, target_id, request_id, detail)
       SELECT ?, j.org_id, 'system', NULL, 'tag.job.cancelled', 'tag_job', j.id, ?,
         json_object('jobId', j.id, 'scannerId', j.scanner_id, 'kind', j.kind, 'reason', 'DEVICE_REVOKED')
       FROM nfc_tag_jobs j WHERE j.state IN ('pending', 'active') AND j.scanner_id IN (SELECT scanner_id FROM scanning_devices WHERE org_id = ? AND staff_user_id IN (SELECT value FROM json_each(?)))`,
      [now, ctx.requestId, ...pin],
    ),
    stmt(
      db,
      `UPDATE nfc_tag_jobs SET state = 'cancelled', ended_at = ?, ended_by = 'system', error_code = 'DEVICE_REVOKED'
       WHERE state IN ('pending', 'active') AND scanner_id IN (SELECT scanner_id FROM scanning_devices WHERE org_id = ? AND staff_user_id IN (SELECT value FROM json_each(?)))`,
      [now, ...pin],
    ),
    stmt(
      db,
      `UPDATE scan_staff SET auth_bump = auth_bump + 1 WHERE org_id = ? AND user_id IN (SELECT value FROM json_each(?))`,
      pin,
    ),
    stmt(
      db,
      `UPDATE scanners SET revoked_at = ?, revoked_reason = 'staff_link_ended'
       WHERE revoked_at IS NULL AND id IN (SELECT scanner_id FROM scanning_devices WHERE org_id = ? AND staff_user_id IN (SELECT value FROM json_each(?)))`,
      [now, ...pin],
    ),
    stmt(
      db,
      `UPDATE sessions SET revoked_at = ?
       WHERE amr = 'org_sso' AND scope_org_id = ? AND revoked_at IS NULL AND user_id IN (SELECT value FROM json_each(?))`,
      [now, orgId, people],
    ),
  ]);
  return { count: results[4]?.meta.changes ?? 0, jobs: await endedOrgSsoJobs(db, orgId, now) };
}

/** One person's access through one org (see `revokeOrgSsoRows`). */
export const revokeOrgSsoSessionRows = (
  ctx: ServiceContext,
  userId: string,
  orgId: string,
  now: number,
) => revokeOrgSsoRows(ctx, orgId, { userId }, now);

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
