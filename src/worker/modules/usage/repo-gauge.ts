import { all, first, run } from '../../platform/db.ts';

/** Time after a local day ends before its gauge is final (AD4: local midnight plus 1 hour). */
export const SETTLE_MS = 3_600_000;
/** How often an org's provisional rows are refreshed. */
export const REFRESH_MS = 10 * 60_000;
/** How long a claimed org is left alone by other minute runs. */
export const LEASE_MS = 5 * 60_000;
/** Days further back than this are never recomputed. */
export const LOOKBACK_MS = 45 * 86_400_000;
/** Orgs one minute run works on at most. */
export const TICK_SLICE = 5;
/**
 * Queries plus Analytics Engine fetches one `usage.tick` may spend. Minute hooks run together in one invocation
 * with no shared counter, so the tick takes about a quarter of its 1,000 subrequests.
 */
export const TICK_BUDGET = 250;

/** An ended local day that has not been made final; `bound` narrows it further. */
const unsettledDay = (bound = '') =>
  `EXISTS (SELECT 1 FROM usage_day_bounds d WHERE d.org_id = o.id AND d.end_ms + ?3 <= ?1 AND d.end_ms > ?1 - ?5${bound}
     AND NOT EXISTS (SELECT 1 FROM usage_gauge_daily u
       WHERE u.org_id = d.org_id AND u.meter = 'live_passes' AND u.local_day = d.local_day AND u.final = 1))`;

/**
 * Orgs due: unleased, and either open with no gauge state yet, provisional rows older than `REFRESH_MS` or an
 * ended day that has not been made final, or closed with such a day from before it closed. Least recently
 * refreshed first. Purged orgs are left out.
 */
export async function orgsDueForGauge(
  db: D1Database,
  now: number,
  limit = TICK_SLICE,
): Promise<string[]> {
  const rows = await all<{ id: string }>(
    db,
    `SELECT o.id FROM orgs o LEFT JOIN usage_gauge_state g ON g.org_id = o.id
     WHERE o.purged_at IS NULL AND (g.org_id IS NULL OR g.claimed_until <= ?1)
       AND ((o.closed_at IS NULL
           AND EXISTS (SELECT 1 FROM usage_periods p WHERE p.org_id = o.id AND p.start_ms <= ?1 AND p.end_ms > ?1)
           AND (g.org_id IS NULL OR g.refreshed_at <= ?1 - ?2 OR ${unsettledDay()}))
         OR (o.closed_at IS NOT NULL AND ${unsettledDay(' AND d.start_ms < o.closed_at')}))
     ORDER BY COALESCE(g.refreshed_at, 0), o.id LIMIT ?4`,
    [now, REFRESH_MS, SETTLE_MS, limit, LOOKBACK_MS],
  );
  return rows.map((r) => r.id);
}

/** Takes the org's lease and returns its expiry, the run's token for `releaseOrg`; null when another run holds it. */
export async function claimOrg(db: D1Database, orgId: string, now: number): Promise<number | null> {
  await run(db, 'INSERT OR IGNORE INTO usage_gauge_state (org_id) VALUES (?)', [orgId]);
  const lease = now + LEASE_MS;
  const { changes } = await run(
    db,
    'UPDATE usage_gauge_state SET claimed_until = ? WHERE org_id = ? AND claimed_until <= ?',
    [lease, orgId, now],
  );
  return changes === 1 ? lease : null;
}

/** Ends this run's lease. A run that overran it leaves the next run's lease and refresh time alone. */
export const releaseOrg = (db: D1Database, orgId: string, now: number, lease: number) =>
  run(
    db,
    'UPDATE usage_gauge_state SET refreshed_at = ?, claimed_until = 0 WHERE org_id = ? AND claimed_until = ?',
    [now, orgId, lease],
  );

/** Start of the earliest day that has begun and is not final yet, or null. */
export async function earliestOpenDay(
  db: D1Database,
  orgId: string,
  now: number,
): Promise<number | null> {
  const row = await first<{ s: number | null }>(
    db,
    `SELECT MIN(d.start_ms) AS s FROM usage_day_bounds d
     WHERE d.org_id = ?1 AND d.start_ms <= ?2 AND d.end_ms > ?2 - ?3
       AND NOT EXISTS (SELECT 1 FROM usage_gauge_daily u
         WHERE u.org_id = d.org_id AND u.meter = 'live_passes' AND u.local_day = d.local_day AND u.final = 1)`,
    [orgId, now, LOOKBACK_MS],
  );
  return row?.s ?? null;
}

/**
 * Counts the passes whose span touches each local day from `since` on and stores them. A span covers
 * `[live_from, effective_to)`; one that ends where it began still touches its day. Event attendees count on the event, not here. A final row is never rewritten.
 */
export const writeGauge = (db: D1Database, orgId: string, since: number, now: number) =>
  run(
    db,
    `INSERT INTO usage_gauge_daily (org_id, meter, local_day, value, final, computed_at)
     SELECT d.org_id, 'live_passes', d.local_day,
       (SELECT COUNT(DISTINCT s.pass_id) FROM pass_live_spans_effective s
        WHERE s.org_id = d.org_id AND s.live_from < d.end_ms AND MAX(s.effective_to, s.live_from + 1) > d.start_ms
          AND NOT EXISTS (SELECT 1 FROM pass_event_pass x WHERE x.pass_id = s.pass_id)),
       CASE WHEN d.end_ms + ?4 <= ?3 THEN 1 ELSE 0 END, ?3
     FROM usage_day_bounds d WHERE d.org_id = ?1 AND d.start_ms >= ?2 AND d.start_ms <= ?3
     ON CONFLICT (org_id, meter, local_day) DO UPDATE
       SET value = excluded.value, final = excluded.final, computed_at = excluded.computed_at
       WHERE usage_gauge_daily.final = 0`,
    [orgId, since, now, SETTLE_MS],
  );
