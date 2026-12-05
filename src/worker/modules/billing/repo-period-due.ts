import { all, first } from '../../platform/db.ts';
import { PERIOD_COLUMNS, type PeriodRow } from './repo-periods.ts';

/** Orgs a tick hands to the queue at most: due closes and unseeded orgs share one read. */
export const TICK_LIMIT = 100;

/** Usage settles and recounts for a while after a period ends; the close waits this long (S1 lead decision 2). */
export const SETTLE_MS = 6 * 3_600_000;
export const DEFER_MS = 15 * 60_000;
export const RETRY_MS = 3_600_000;
export const STALL_MS = 24 * 3_600_000;

export interface UsagePeriodRow {
  org_id: string;
  start_ms: number;
  end_ms: number;
  month: string;
  time_zone: string;
  utc_fallback: number;
  covered_to: number;
}

const USAGE_COLUMNS = 'org_id, start_ms, end_ms, month, time_zone, utc_fallback, covered_to';

/**
 * One read for the minute hook: orgs with an open period past its due time, and billable orgs whose chain needs a
 * period (none yet and a usage period holds the subscription's start, or the usage period after the last close is
 * there). Closes sort before seeds, so a backlog of seeds never starves a due close. Each org is one job; the job decides what is due, so an org listed twice is harmless.
 */
export const tickOrgs = async (
  db: D1Database,
  now: number,
  limit = TICK_LIMIT,
): Promise<string[]> =>
  (
    await all<{ org_id: string }>(
      db,
      `SELECT org_id FROM (
         SELECT org_id, due_at AS k FROM billing_periods WHERE status = 'open' AND due_at <= ?1
         UNION ALL
         SELECT a.org_id, ?1 + 1 AS k FROM billing_accounts a JOIN orgs o ON o.id = a.org_id
         WHERE a.billable = 1 AND o.status <> 'deleted' AND o.purged_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM billing_periods b WHERE b.org_id = a.org_id AND b.status = 'open')
           AND EXISTS (SELECT 1 FROM billing_subscriptions s WHERE s.org_id = a.org_id AND s.status = 'active')
           AND ((NOT EXISTS (SELECT 1 FROM billing_periods b WHERE b.org_id = a.org_id)
                 AND EXISTS (SELECT 1 FROM billing_subscriptions s JOIN usage_periods u
                   ON u.org_id = s.org_id AND s.starts_at >= u.start_ms AND s.starts_at < u.end_ms
                   WHERE s.org_id = a.org_id AND s.status = 'active'))
             OR EXISTS (SELECT 1 FROM usage_periods u WHERE u.org_id = a.org_id
                AND u.start_ms = (SELECT MAX(b.end_ms) FROM billing_periods b WHERE b.org_id = a.org_id)))
       ) GROUP BY org_id ORDER BY MIN(k), org_id LIMIT ?2`,
      [now, limit],
    )
  ).map((r) => r.org_id);

export const orgState = (db: D1Database, orgId: string) =>
  first<{ status: string; purged_at: number | null }>(
    db,
    'SELECT status, purged_at FROM orgs WHERE id = ?',
    [orgId],
  );

/** The first usage period that ends after the instant: the one holding it, or the next if usage began later. */
export const usagePeriodFrom = (db: D1Database, orgId: string, ms: number) =>
  first<UsagePeriodRow>(
    db,
    `SELECT ${USAGE_COLUMNS} FROM usage_periods WHERE org_id = ? AND end_ms > ? ORDER BY start_ms LIMIT 1`,
    [orgId, ms],
  );

/** The earliest start among the org's live subscriptions: where its chain of periods begins. */
export const firstSubscriptionStart = async (db: D1Database, orgId: string) =>
  (
    await first<{ at: number | null }>(
      db,
      `SELECT MIN(starts_at) AS at FROM billing_subscriptions WHERE org_id = ? AND status IN ('active', 'ended')`,
      [orgId],
    )
  )?.at ?? null;

/** The closed period that ends where this one starts. */
export const previousPeriod = (db: D1Database, orgId: string, startMs: number) =>
  first<PeriodRow>(
    db,
    `SELECT ${PERIOD_COLUMNS} FROM billing_periods WHERE org_id = ? AND end_ms = ? AND status = 'closed'`,
    [orgId, startMs],
  );

export const usagePeriodStarting = (db: D1Database, orgId: string, startMs: number) =>
  first<UsagePeriodRow>(
    db,
    `SELECT ${USAGE_COLUMNS} FROM usage_periods WHERE org_id = ? AND start_ms = ?`,
    [orgId, startMs],
  );

/** The oldest open period. */
export const oldestOpen = (db: D1Database, orgId: string) =>
  first<{ start_ms: number }>(
    db,
    `SELECT start_ms FROM billing_periods WHERE org_id = ? AND status = 'open' ORDER BY start_ms LIMIT 1`,
    [orgId],
  );

/** The last period of the chain: the one whose end the next period starts at. */
export const lastPeriod = (db: D1Database, orgId: string) =>
  first<{ start_ms: number; end_ms: number }>(
    db,
    'SELECT start_ms, end_ms FROM billing_periods WHERE org_id = ? ORDER BY start_ms DESC LIMIT 1',
    [orgId],
  );

/** Usage is settled when it covers the period and the period's last local day is final (the gauge's one-hour settle). */
export const usageSettled = async (
  db: D1Database,
  orgId: string,
  p: { start_ms: number; end_ms: number; covered_to: number },
): Promise<boolean> => {
  if (p.covered_to < p.end_ms) return false;
  const row = await first<{ final: number | null }>(
    db,
    `SELECT g.final FROM usage_day_bounds b
     LEFT JOIN usage_gauge_daily g ON g.org_id = b.org_id AND g.meter = 'live_passes' AND g.local_day = b.local_day
     WHERE b.org_id = ? AND b.start_ms >= ? AND b.start_ms < ? ORDER BY b.start_ms DESC LIMIT 1`,
    [orgId, p.start_ms, p.end_ms],
  );
  return row?.final === 1;
};
