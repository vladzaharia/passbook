import { first } from '../../platform/db.ts';

/**
 * The breaker of an instance's credential is open: some instance on the same source credential is rate limited past
 * `?`. CROSS JOIN pins the order so the partial index on `rate_limited_until` drives the lookup; without it the
 * planner walks every instance on the credential. The finish step writes `rate_limited_until` on the instance row under its own grant; the siblings share it.
 */
/** The instance-id column expressions the callers pass; the fragment goes into SQL, so it is never free text. */
export type BreakerInstanceColumn = 'op.instance_id' | 'i.id';

export const breakerOpenSql = (instanceId: BreakerInstanceColumn) =>
  `EXISTS (SELECT 1 FROM wallet_provider_instances bi
    CROSS JOIN wallet_provider_accounts ba ON ba.id = bi.account_id
    WHERE bi.rate_limited_until > ? AND ba.credential_source_id = (
      SELECT sa.credential_source_id FROM wallet_provider_instances si
      JOIN wallet_provider_accounts sa ON sa.id = si.account_id WHERE si.id = ${instanceId}))`;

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

/** How many credentials have an open breaker at `now`, by scope. */
export async function countOpenBreakers(
  db: D1Database,
  now: number,
): Promise<{ platform: number; org: number }> {
  const row = await first<{ platform: number; org: number }>(
    db,
    `SELECT COALESCE(SUM(c.scope = 'platform'), 0) AS platform, COALESCE(SUM(c.scope <> 'platform'), 0) AS org
    FROM wallet_credentials c WHERE EXISTS (SELECT 1 FROM wallet_provider_accounts a
      JOIN wallet_provider_instances i ON i.account_id = a.id
      WHERE a.credential_source_id = c.id AND i.rate_limited_until > ?)`,
    [now],
  );
  return { platform: row?.platform ?? 0, org: row?.org ?? 0 };
}
