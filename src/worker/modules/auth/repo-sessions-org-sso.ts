import { all } from '../../platform/db.ts';
import type { RevokedJob } from './repo-sessions-read.ts';

type Db = D1Database;

/** Whose access to end in one org: one person, or the org sign-on people of the org (of one email domain, if given). */
export type OrgSsoScope = { userId: string } | { domain?: string };

/**
 * People with org sign-on sessions in an org (of one email domain, if given), live or ended.
 * Until R2b2 adds linked identities (org_sso_identities), a person's domain is that of their primary email.
 */
export const orgSsoUserIds = async (db: Db, orgId: string, domain?: string) =>
  (
    await all<{ user_id: string }>(
      db,
      `SELECT DISTINCT user_id FROM sessions WHERE amr = 'org_sso' AND scope_org_id = ?${
        domain ? ' AND user_id IN (SELECT id FROM users WHERE lower(primary_email) LIKE ?)' : ''
      }`,
      domain ? [orgId, `%@${domain}`] : [orgId],
    )
  ).map((r) => r.user_id);

/** The live tag jobs that `revokeOrgSsoRows` ended at `now`, for the caller to ring after the commit. */
export async function endedOrgSsoJobs(db: Db, orgId: string, now: number): Promise<RevokedJob[]> {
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
       AND org_id = ? AND scanner_id IN (SELECT id FROM scanners WHERE revoked_reason = 'staff_link_ended' AND revoked_at = ?)`,
    [now, orgId, now],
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
