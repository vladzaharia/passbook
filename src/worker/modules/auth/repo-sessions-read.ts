import type { Amr } from '../../platform/auth.ts';
import { all } from '../../platform/db.ts';
import type { JobRow } from '../nfc/repo-tag-jobs.ts';

type Db = D1Database;
export type RevokedJob = Pick<JobRow, 'id' | 'orgId' | 'mode' | 'scannerId' | 'kind' | 'state'>;

export interface SessionRow {
  id_hash: string;
  user_id: string;
  amr: Amr;
  auth_time: number | null;
  roles: string;
  csrf_secret: string;
  created_at: number;
  last_seen_at: number;
  idle_expires_at: number;
  expires_at: number;
  revoked_at: number | null;
  ip_prefix: string | null;
  user_agent: string | null;
  /** `web` or `app`: where the session was made (`lifetimeFor`). */
  client: 'web' | 'app';
  user_status: 'active' | 'disabled';
  /** `auth.consoleEmailUntil` for an email session of a user in `console_email_grace`; null otherwise. */
  console_until: number | null;
  /** `org_sso` only: the one org the session acts in. */
  scope_org_id: string | null;
}

export const listLiveSessions = (db: Db, userId: string, now: number) =>
  all<SessionRow>(
    db,
    `SELECT s.*, 'active' AS user_status FROM sessions s
     WHERE s.user_id = ? AND s.revoked_at IS NULL AND s.expires_at > ? AND s.idle_expires_at > ?
     ORDER BY s.last_seen_at DESC LIMIT 100`,
    [userId, now, now],
  );

export const listRecentSessions = (db: Db, userId: string, limit = 20) =>
  all<SessionRow>(
    db,
    `SELECT s.*, 'active' AS user_status FROM sessions s WHERE s.user_id = ?
     ORDER BY s.created_at DESC LIMIT ?`,
    [userId, limit],
  );

/** The live jobs of the unrevoked devices a staff member's link holds. */
export async function liveJobsOfStaffLink(
  db: Db,
  userId: string,
  orgId?: string,
): Promise<RevokedJob[]> {
  const rows = await all<{
    id: string;
    org_id: string;
    mode: RevokedJob['mode'];
    scanner_id: string;
    kind: RevokedJob['kind'];
    state: RevokedJob['state'];
  }>(
    db,
    `SELECT j.id, j.org_id, j.mode, j.scanner_id, j.kind, j.state FROM nfc_tag_jobs j
     WHERE j.state IN ('pending', 'active')
       AND j.scanner_id IN (SELECT d.scanner_id FROM scanning_devices d JOIN scanners s ON s.id = d.scanner_id
         WHERE d.staff_user_id = ? AND s.revoked_at IS NULL${orgId === undefined ? '' : ' AND d.org_id = ?'})`,
    orgId === undefined ? [userId] : [userId, orgId],
  );
  return rows.map((r) => ({
    id: r.id,
    orgId: r.org_id,
    mode: r.mode,
    scannerId: r.scanner_id,
    kind: r.kind,
    state: r.state,
  }));
}
