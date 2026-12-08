import { run } from '../../platform/db.ts';

/**
 * The only insert of an org sign-on session. It writes the row only while the sign-on that vouched for it still holds,
 * in the same statement: the config is enabled or enforced at the flow's version, the person's email domain is
 * verified, not suspended and checked within `windowMs`, the person is active and still linked to the subject.
 * Returns whether a row was written.
 */
export async function insertOrgSsoSession(
  db: D1Database,
  s: {
    idHash: string;
    userId: string;
    orgId: string;
    csrfSecret: string;
    authTime: number | null;
    now: number;
    idleExpiresAt: number;
    expiresAt: number;
    ipPrefix: string | null;
    userAgent: string | null;
    configVersion: number;
    issuer: string;
    subject: string;
    domain: string;
    domainSince: number;
  },
): Promise<boolean> {
  const res = await run(
    db,
    `INSERT INTO sessions (id_hash, user_id, amr, auth_time, roles, csrf_secret, created_at, last_seen_at,
       idle_expires_at, expires_at, ip_prefix, user_agent, client, scope_org_id)
     SELECT ?, ?, 'org_sso', ?, '["user"]', ?, ?, ?, ?, ?, ?, ?, 'web', ?
     WHERE EXISTS (SELECT 1 FROM org_sso_configs c WHERE c.org_id = ? AND c.version = ? AND c.issuer = ?
                     AND c.state IN ('enabled', 'enforced'))
       AND EXISTS (SELECT 1 FROM org_sso_domains d WHERE d.org_id = ? AND d.domain = ? AND d.verified_at IS NOT NULL
                     AND d.suspended_at IS NULL AND d.last_ok_at >= ?)
       AND EXISTS (SELECT 1 FROM users u WHERE u.id = ? AND u.status = 'active')
       AND EXISTS (SELECT 1 FROM org_sso_identities i WHERE i.org_id = ? AND i.issuer = ? AND i.subject = ? AND i.user_id = ?)`,
    [
      s.idHash,
      s.userId,
      s.authTime,
      s.csrfSecret,
      s.now,
      s.now,
      s.idleExpiresAt,
      s.expiresAt,
      s.ipPrefix,
      s.userAgent,
      s.orgId,
      s.orgId,
      s.configVersion,
      s.issuer,
      s.orgId,
      s.domain,
      s.domainSince,
      s.userId,
      s.orgId,
      s.issuer,
      s.subject,
      s.userId,
    ],
  );
  return res.changes > 0;
}
