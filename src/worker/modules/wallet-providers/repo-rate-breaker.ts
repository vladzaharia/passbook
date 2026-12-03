import { first } from '../../platform/db.ts';

/** The breaker of an instance's credential is open: the account's source credential is rate limited past `?`. */
export const breakerOpenSql = (instanceId: string) =>
  `EXISTS (SELECT 1 FROM wallet_provider_instances bi
    JOIN wallet_provider_accounts ba ON ba.id = bi.account_id
    JOIN wallet_credentials bc ON bc.id = ba.credential_source_id
    WHERE bi.id = ${instanceId} AND bc.rate_limited_until > ?)`;

/**
 * Opens the breaker of the instance's credential until `until`; an open breaker is never shortened. Returns the
 * credential and its scope, or null when the instance has no credential source (a legacy account).
 */
export function openRateBreaker(
  db: D1Database,
  p: { instanceId: string; until: number },
): Promise<{ id: string; scope: string } | null> {
  return first(
    db,
    `UPDATE wallet_credentials SET rate_limited_until = MAX(COALESCE(rate_limited_until, 0), ?)
    WHERE id = (SELECT ba.credential_source_id FROM wallet_provider_instances bi
      JOIN wallet_provider_accounts ba ON ba.id = bi.account_id WHERE bi.id = ?)
    RETURNING id, scope`,
    [p.until, p.instanceId],
  );
}

/** How many credentials have an open breaker at `now`, by scope. */
export async function countOpenBreakers(
  db: D1Database,
  now: number,
): Promise<{ platform: number; org: number }> {
  const row = await first<{ platform: number; org: number }>(
    db,
    `SELECT COALESCE(SUM(scope = 'platform'), 0) AS platform, COALESCE(SUM(scope <> 'platform'), 0) AS org
    FROM wallet_credentials WHERE rate_limited_until > ?`,
    [now],
  );
  return { platform: row?.platform ?? 0, org: row?.org ?? 0 };
}
