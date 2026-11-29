import { all, batch, stmt } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

/** Meters shown against "up to" amounts: reviewed, never billed or blocked (AD4). Stored in `usage_daily`. */
export type SoftMeter = 'pass_updates' | 'scans' | 'api_calls' | 'webhook_deliveries';

/** Analytics Engine dataset and event name the API calls are counted from. */
export const API_DATASET = 'wallet_events';
export const API_EVENT = 'api.call';
/** Most days one run asks Analytics Engine about: one HTTP call each. */
export const API_DAYS_PER_RUN = 7;

const UPSERT = `ON CONFLICT (org_id, meter, local_day) DO UPDATE SET quantity = excluded.quantity`;

/** Per local day from `since`: Live rows of a domain table whose time column falls inside the day. */
const rollup = (meter: SoftMeter, from: string, time: string, filter: string) =>
  `INSERT INTO usage_daily (org_id, meter, local_day, quantity, utc_fallback)
   SELECT ?1, '${meter}', d.local_day, COUNT(*), 0 FROM ${from}
   JOIN usage_day_bounds d ON d.org_id = ?1 AND ${time} >= d.start_ms AND ${time} < d.end_ms
   WHERE ${filter} AND ${time} >= ?2 AND ${time} < ?3 + 1
   GROUP BY d.local_day ${UPSERT}`;

const ROLLUPS: readonly string[] = [
  rollup(
    'pass_updates',
    'pass_versions v JOIN passes p ON p.id = v.pass_id',
    'v.created_at',
    "p.org_id = ?1 AND p.mode = 'live' AND v.cause != 'create'",
  ),
  rollup('scans', 'scans x', 'x.at', "x.org_id = ?1 AND x.mode = 'live' AND x.state = 'done'"),
  rollup(
    'webhook_deliveries',
    'webhook_deliveries w',
    'w.finished_at',
    "w.org_id = ?1 AND w.mode = 'live' AND w.state = 'delivered'",
  ),
];

/** Rolls the three D1-backed soft meters up for every local day from `since` to now, replacing those rows. */
export async function rollupSoftMeters(
  db: D1Database,
  orgId: string,
  since: number,
  now: number,
): Promise<void> {
  await batch(
    db,
    ROLLUPS.map((sql) => stmt(db, sql, [orgId, since, now])),
  );
}

/** The AE SQL for one org and instant range. Ids and times are bound by value into a string the API accepts. */
export const apiCallsSql = (orgId: string, fromMs: number, toMs: number): string =>
  `SELECT SUM(_sample_interval) AS n FROM ${API_DATASET}
   WHERE blob1 = '${API_EVENT}' AND blob2 = '${orgId.replace(/[^\w-]/g, '')}'
   AND timestamp >= toDateTime(${Math.floor(fromMs / 1000)}) AND timestamp < toDateTime(${Math.floor(toMs / 1000)})`;

/**
 * API calls per day through the Analytics Engine SQL API, only when `CF_ANALYTICS_TOKEN` and `CF_ACCOUNT_ID`
 * are set. A failed query is logged and the day keeps its last value.
 */
export async function rollupApiCalls(
  ctx: ServiceContext,
  orgId: string,
  since: number,
  now: number,
): Promise<void> {
  const { CF_ANALYTICS_TOKEN: token, CF_ACCOUNT_ID: account } = ctx.env;
  if (!token || !account) return;
  const db = ctx.env.DB;
  const days = await all<{ local_day: string; start_ms: number; end_ms: number }>(
    db,
    `SELECT local_day, start_ms, end_ms FROM usage_day_bounds
     WHERE org_id = ? AND start_ms >= ? AND start_ms <= ? ORDER BY start_ms DESC LIMIT ?`,
    [orgId, since, now, API_DAYS_PER_RUN],
  );
  const writes = [];
  for (const day of days) {
    try {
      const res = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${account}/analytics_engine/sql`,
        {
          method: 'POST',
          headers: { authorization: `Bearer ${token}` },
          body: apiCallsSql(orgId, day.start_ms, Math.min(day.end_ms, now)),
        },
      );
      if (!res.ok) throw new Error(`Analytics SQL ${res.status}`);
      const body = (await res.json()) as { data?: { n?: unknown }[] };
      const n = Number(body.data?.[0]?.n ?? 0);
      if (!Number.isFinite(n) || n < 0) throw new Error('Unexpected analytics SQL response');
      writes.push(
        stmt(
          db,
          `INSERT INTO usage_daily (org_id, meter, local_day, quantity, utc_fallback)
           VALUES (?, 'api_calls', ?, ?, 0) ${UPSERT}`,
          [orgId, day.local_day, Math.round(n)],
        ),
      );
    } catch (error) {
      ctx.log.error('usage.api_calls_failed', { code: 'USAGE_API_CALLS', orgId, error });
    }
  }
  if (writes.length > 0) await batch(db, writes);
}
