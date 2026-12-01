import { all, first } from '../../platform/db.ts';
import type { PeriodRow } from './repo-daily.ts';

export interface DayValue {
  day: string;
  value: number;
}

export const orgExists = async (db: D1Database, orgId: string): Promise<boolean> =>
  (await first(db, 'SELECT 1 AS x FROM orgs WHERE id = ?', [orgId])) !== null;

/** The period named `month` as the org's period table holds it (zone as snapshotted at its start). */
export async function periodByMonth(
  db: D1Database,
  orgId: string,
  month: string,
): Promise<PeriodRow | null> {
  const rows = await all<PeriodRow>(
    db,
    `SELECT org_id, start_ms, end_ms, month, time_zone, utc_fallback, covered_to, recount_closed_at
     FROM usage_periods WHERE org_id = ? AND month = ?`,
    [orgId, month],
  );
  return rows[0] ?? null;
}

/** The period holding `now`, or null when the minute hook has not made one yet. */
export async function periodAtNow(
  db: D1Database,
  orgId: string,
  now: number,
): Promise<PeriodRow | null> {
  const rows = await all<PeriodRow>(
    db,
    `SELECT org_id, start_ms, end_ms, month, time_zone, utc_fallback, covered_to, recount_closed_at
     FROM usage_periods WHERE org_id = ?1 AND start_ms <= ?2 AND end_ms > ?2`,
    [orgId, now],
  );
  return rows[0] ?? null;
}

/** One value per local day of the period, zero where nothing was counted. Counted meters read `usage_daily`. */
export const countedDays = (db: D1Database, orgId: string, meter: string, p: PeriodRow) =>
  all<DayValue>(
    db,
    `SELECT b.local_day AS day, COALESCE(u.quantity, 0) AS value FROM usage_day_bounds b
     LEFT JOIN usage_daily u ON u.org_id = b.org_id AND u.meter = ?2 AND u.local_day = b.local_day
     WHERE b.org_id = ?1 AND b.start_ms >= ?3 AND b.start_ms < ?4 ORDER BY b.start_ms`,
    [orgId, meter, p.start_ms, p.end_ms],
  );

/** The gauge's value per local day of the period. */
export const gaugeDays = (db: D1Database, orgId: string, p: PeriodRow) =>
  all<DayValue>(
    db,
    `SELECT b.local_day AS day, COALESCE(g.value, 0) AS value FROM usage_day_bounds b
     LEFT JOIN usage_gauge_daily g ON g.org_id = b.org_id AND g.meter = 'live_passes' AND g.local_day = b.local_day
     WHERE b.org_id = ?1 AND b.start_ms >= ?2 AND b.start_ms < ?3 ORDER BY b.start_ms`,
    [orgId, p.start_ms, p.end_ms],
  );
