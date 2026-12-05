import { all, first } from '../../platform/db.ts';

/**
 * The breaker of an instance is open: some instance on the same source credential AND the same issuer (the account's
 * `identity_hash`) is rate limited past `?`. CROSS JOIN pins the order so the partial index on `rate_limited_until`
 * drives the lookup; the finish step writes that column on the instance row under its own grant.
 * Google documents 20 requests/s without a scope. Per issuer, this key is exact; per project, each issuer's breaker
 * opens on its own 429, costing a few extra rate-limited calls. Do not widen it to the whole credential without the
 * Cloud project's quota page showing a project-wide metric.
 */
/** The instance-id column expressions the callers pass; the fragment goes into SQL, so it is never free text. */
export type BreakerInstanceColumn = 'op.instance_id' | 'i.id';

export const breakerOpenSql = (instanceId: BreakerInstanceColumn) =>
  `EXISTS (SELECT 1 FROM wallet_provider_instances bi
    CROSS JOIN wallet_provider_accounts ba ON ba.id = bi.account_id
    WHERE bi.rate_limited_until > ? AND EXISTS (
      SELECT 1 FROM wallet_provider_instances si JOIN wallet_provider_accounts sa ON sa.id = si.account_id
      WHERE si.id = ${instanceId} AND sa.credential_source_id = ba.credential_source_id
        AND sa.identity_hash IS ba.identity_hash))`;

/** The credential and scope an instance draws on, or null for a legacy account with no credential source. */
export function credentialOfInstance(
  db: D1Database,
  instanceId: string,
): Promise<{ id: string; scope: string } | null> {
  return first(
    db,
    `SELECT c.id, c.scope FROM wallet_provider_instances i
    JOIN wallet_provider_accounts a ON a.id = i.account_id
    JOIN wallet_credentials c ON c.id = a.credential_source_id WHERE i.id = ?`,
    [instanceId],
  );
}

/**
 * The open breakers at `now`: one per credential and issuer, counted by credential scope, with the orgs holding
 * them; `keyOrgs` leaves out personal organizations.
 */
export async function countOpenBreakers(
  db: D1Database,
  now: number,
): Promise<{ platform: number; org: number; orgs: string[]; keyOrgs: string[] }> {
  const rows = await all<{
    scope: string;
    credentialId: string;
    issuer: string | null;
    orgName: string;
    personal: number;
  }>(
    db,
    `SELECT DISTINCT c.scope AS scope, a.credential_source_id AS credentialId, a.identity_hash AS issuer, o.name AS orgName,
      o.personal_user_id IS NOT NULL AS personal
    FROM wallet_provider_instances i
    JOIN wallet_provider_accounts a ON a.id = i.account_id
    JOIN wallet_credentials c ON c.id = a.credential_source_id
    JOIN orgs o ON o.id = a.org_id
    WHERE i.rate_limited_until > ? ORDER BY o.name LIMIT 200`,
    [now],
  );
  const keys = new Set<string>();
  const out = { platform: 0, org: 0, orgs: [] as string[], keyOrgs: [] as string[] };
  for (const r of rows) {
    const key = `${r.credentialId}:${r.issuer}`;
    if (!keys.has(key)) {
      keys.add(key);
      out[r.scope === 'platform' ? 'platform' : 'org'] += 1;
    }
    if (out.orgs.length < 5 && !out.orgs.includes(r.orgName)) out.orgs.push(r.orgName);
    if (!r.personal && out.keyOrgs.length < 5 && !out.keyOrgs.includes(r.orgName))
      out.keyOrgs.push(r.orgName);
  }
  return out;
}
