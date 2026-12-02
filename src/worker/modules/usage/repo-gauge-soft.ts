import type { SoftMeterId } from '../../../shared/catalog/types.ts';
import { all, batch, stmt } from '../../platform/db.ts';

/** Meters shown against "up to" amounts: reviewed, never billed or blocked (AD4). Stored in `usage_daily`. */
export type SoftMeter = SoftMeterId;

const UPSERT = `ON CONFLICT (org_id, meter, local_day) DO UPDATE SET quantity = excluded.quantity`;

/** Per local day from `since`: Live rows of a domain table whose time column falls inside the day, before `until`. */
const rollup = (meter: SoftMeter, from: string, time: string, filter: string) =>
  `INSERT INTO usage_daily (org_id, meter, local_day, quantity, utc_fallback)
   SELECT ?1, '${meter}', d.local_day, COUNT(*), 0 FROM ${from}
   JOIN usage_day_bounds d ON d.org_id = ?1 AND ${time} >= d.start_ms AND ${time} < d.end_ms
   WHERE ${filter} AND ${time} >= ?2 AND ${time} < ?3
   GROUP BY d.local_day ${UPSERT}`;

/** The meters rolled up from D1; `api_calls` comes from Analytics Engine. */
const D1_METERS = ['pass_updates', 'scans', 'webhook_deliveries'] as const;

/** The days the rollup rewrites are replaced whole: a day whose source rows are gone reads zero, not its earlier count. */
const CLEAR = `DELETE FROM usage_daily WHERE org_id = ?1 AND meter IN (${D1_METERS.map((m) => `'${m}'`).join(', ')})
   AND local_day IN (SELECT local_day FROM usage_day_bounds WHERE org_id = ?1 AND start_ms >= ?2 AND start_ms < ?3)`;

const ROLLUPS: readonly string[] = [
  CLEAR,
  // A re-sign after an identity rotation is PassBook's housekeeping; a template or branding reissue is the org's.
  rollup(
    'pass_updates',
    'pass_versions v JOIN passes p ON p.id = v.pass_id',
    'v.created_at',
    "p.org_id = ?1 AND p.mode = 'live' AND v.cause NOT IN ('create', 'resign')",
  ),
  rollup('scans', 'scans x', 'x.at', "x.org_id = ?1 AND x.mode = 'live' AND x.state = 'done'"),
  rollup(
    'webhook_deliveries',
    'webhook_deliveries w',
    'w.finished_at',
    "w.org_id = ?1 AND w.mode = 'live' AND w.state = 'delivered'",
  ),
];

/** Rolls the three D1-backed soft meters up for every local day from `since` to `until`, replacing those days in one batch. */
export async function rollupSoftMeters(
  db: D1Database,
  orgId: string,
  since: number,
  until: number,
): Promise<void> {
  await batch(
    db,
    ROLLUPS.map((sql) => stmt(db, sql, [orgId, since, until])),
  );
}

export interface DayRange {
  local_day: string;
  start_ms: number;
  end_ms: number;
}

/** The oldest `limit` local days that began at or after `since`. */
export const recentDays = (
  db: D1Database,
  orgId: string,
  since: number,
  now: number,
  limit: number,
) =>
  all<DayRange>(
    db,
    `SELECT local_day, start_ms, end_ms FROM usage_day_bounds
     WHERE org_id = ? AND start_ms >= ? AND start_ms <= ? ORDER BY start_ms ASC LIMIT ?`,
    [orgId, since, now, limit],
  );

/** When the `limit`-th oldest local day from `since` ends, or null when no day has begun. */
export const dayHorizon = async (
  db: D1Database,
  orgId: string,
  since: number,
  now: number,
  limit: number,
) => (await recentDays(db, orgId, since, now, limit)).at(-1)?.end_ms ?? null;

/** Stores API-call counts per local day, replacing earlier ones. */
export const writeApiCalls = (
  db: D1Database,
  orgId: string,
  counts: readonly { localDay: string; quantity: number }[],
) =>
  batch(
    db,
    counts.map((c) =>
      stmt(
        db,
        `INSERT INTO usage_daily (org_id, meter, local_day, quantity, utc_fallback)
         VALUES (?, 'api_calls', ?, ?, 0) ${UPSERT}`,
        [orgId, c.localDay, c.quantity],
      ),
    ),
  );

/** Analytics Engine dataset and event name the API calls are counted from. */
export const API_DATASET = 'wallet_events';
export const API_EVENT = 'api.call';
/** The AE SQL for one org and instant range. Ids and times are bound by value into a string the API accepts. */
export const apiCallsSql = (orgId: string, fromMs: number, toMs: number): string =>
  `SELECT SUM(_sample_interval) AS n FROM ${API_DATASET}
   WHERE blob1 = '${API_EVENT}' AND blob6 = 'live' AND blob2 = '${orgId.replace(/[^\w-]/g, '')}'
   AND timestamp >= toDateTime(${Math.floor(fromMs / 1000)}) AND timestamp < toDateTime(${Math.floor(toMs / 1000)})`;
