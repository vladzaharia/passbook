import { first } from '../../platform/db.ts';
import { OPEN } from './repo-runs.ts';

export interface PlatformSums {
  totalMicros: number;
  freeMicros: number;
}

/** Platform spend of a platform month, open reservations included. The only function here without an org. */
export async function platformMonthSums(db: D1Database, month: string): Promise<PlatformSums> {
  const row = await first<{ total: number; free: number }>(
    db,
    `SELECT COALESCE(SUM(c), 0) AS total, COALESCE(SUM(CASE WHEN free_bucket = 1 THEN c END), 0) AS free
     FROM (SELECT free_bucket, CASE WHEN status IN ${OPEN} THEN MAX(reserved_credits * 10000, cost_micros)
         ELSE cost_micros END AS c FROM ai_runs WHERE platform_month = ?)`,
    [month],
  );
  return { totalMicros: row?.total ?? 0, freeMicros: row?.free ?? 0 };
}

/** One org's draw in a platform month, counted like `platformMonthSums`. */
export async function orgMonthMicros(
  db: D1Database,
  orgId: string,
  month: string,
): Promise<number> {
  const row = await first<{ total: number }>(
    db,
    `SELECT COALESCE(SUM(CASE WHEN status IN ${OPEN} THEN MAX(reserved_credits * 10000, cost_micros)
       ELSE cost_micros END), 0) AS total FROM ai_runs WHERE platform_month = ? AND org_id = ?`,
    [month, orgId],
  );
  return row?.total ?? 0;
}

export interface OrgCredits {
  /** `ai.credits` of the plan; 0 when the key is missing or not a number (fails closed). */
  limit: number;
  /** Credits the ledger holds for the org month. */
  used: number;
  /** Reserved by open runs. */
  open: number;
  /** Credits the ledger holds for the local day. */
  dayUsed: number;
  openRuns: number;
  preset: string | null;
}

export async function orgCredits(
  db: D1Database,
  orgId: string,
  orgMonth: string,
  localDay: string,
): Promise<OrgCredits> {
  const row = await first<{
    lim: number | null;
    used: number;
    open: number;
    day_used: number;
    open_runs: number;
    preset: string | null;
  }>(
    db,
    `SELECT
       (SELECT CASE json_type(v.value) WHEN 'integer' THEN CAST(v.value AS INTEGER) END
          FROM org_entitlement_values v WHERE v.org_id = ?1 AND v.key = 'ai.credits') AS lim,
       (SELECT COALESCE(SUM(u.quantity), 0) FROM usage_daily u
          WHERE u.org_id = ?1 AND u.meter = 'ai_credits' AND u.local_day >= ?2 AND u.local_day < ?3) AS used,
       (SELECT COALESCE(SUM(r.reserved_credits), 0) FROM ai_runs r
          WHERE r.org_id = ?1 AND r.status IN ${OPEN}) AS open,
       (SELECT COALESCE(SUM(u.quantity), 0) FROM usage_daily u
          WHERE u.org_id = ?1 AND u.meter = 'ai_credits' AND u.local_day = ?4) AS day_used,
       (SELECT COUNT(*) FROM ai_runs r WHERE r.org_id = ?1 AND r.status IN ${OPEN}) AS open_runs,
       (SELECT e.preset FROM org_entitlements e WHERE e.org_id = ?1) AS preset`,
    [orgId, `${orgMonth}-01`, `${orgMonth}-32`, localDay],
  );
  return {
    limit: row?.lim ?? 0,
    used: row?.used ?? 0,
    open: row?.open ?? 0,
    dayUsed: row?.day_used ?? 0,
    openRuns: row?.open_runs ?? 0,
    preset: row?.preset ?? null,
  };
}

export async function orgPreset(db: D1Database, orgId: string): Promise<string | null> {
  const row = await first<{ preset: string }>(
    db,
    'SELECT preset FROM org_entitlements WHERE org_id = ?',
    [orgId],
  );
  return row?.preset ?? null;
}
