import { all, first, run } from '../../platform/db.ts';

export interface OverageRow {
  org_id: string;
  cap_minor: number | null;
  alerts: number;
  period_start: number;
  period_end: number;
  extras_minor: number;
  effective_cap_minor: number | null;
  paused: number;
  computed_at: number;
  updated_at: number;
}

export const overageRow = (db: D1Database, orgId: string) =>
  first<OverageRow>(
    db,
    `SELECT org_id, cap_minor, alerts, period_start, period_end, extras_minor, effective_cap_minor, paused,
       computed_at, updated_at FROM billing_overage WHERE org_id = ?`,
    [orgId],
  );

export const orgName = (db: D1Database, orgId: string) =>
  first<{ name: string }>(db, 'SELECT name FROM orgs WHERE id = ?', [orgId]);

/** Orgs with an active subscription whose figures are older than `before`, oldest first. */
export const dueForOverage = (db: D1Database, before: number, limit: number) =>
  all<{ org_id: string }>(
    db,
    `SELECT s.org_id FROM billing_subscriptions s
     JOIN orgs o ON o.id = s.org_id AND o.status = 'active'
     LEFT JOIN billing_overage b ON b.org_id = s.org_id
     WHERE s.status = 'active' AND COALESCE(b.computed_at, 0) <= ?
     ORDER BY COALESCE(b.computed_at, 0), s.org_id LIMIT ?`,
    [before, limit],
  );

export interface OverageFigures {
  periodStart: number;
  periodEnd: number;
  extrasMinor: number;
  effectiveCapMinor: number | null;
  paused: boolean;
}

/** Stores a recompute's figures, keeping the org's custom cap and alert preference. */
export const writeFigures = (db: D1Database, orgId: string, f: OverageFigures, now: number) =>
  run(
    db,
    `INSERT INTO billing_overage (org_id, period_start, period_end, extras_minor, effective_cap_minor, paused, computed_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (org_id) DO UPDATE SET period_start = excluded.period_start, period_end = excluded.period_end,
       extras_minor = excluded.extras_minor, effective_cap_minor = excluded.effective_cap_minor,
       paused = excluded.paused, computed_at = excluded.computed_at`,
    [
      orgId,
      f.periodStart,
      f.periodEnd,
      f.extrasMinor,
      f.effectiveCapMinor,
      f.paused ? 1 : 0,
      now,
      now,
    ],
  );

/** Starts the back-off of an org the recompute could not rate: it is tried again in an hour. */
export const markOverage = (db: D1Database, orgId: string, now: number) =>
  run(
    db,
    `INSERT INTO billing_overage (org_id, computed_at, updated_at) VALUES (?, ?, ?)
     ON CONFLICT (org_id) DO UPDATE SET computed_at = excluded.computed_at`,
    [orgId, now, now],
  );

export const writeSettings = (
  db: D1Database,
  orgId: string,
  s: { capMinor: number | null; alerts: boolean },
  now: number,
) =>
  run(
    db,
    `INSERT INTO billing_overage (org_id, cap_minor, alerts, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (org_id) DO UPDATE SET cap_minor = excluded.cap_minor, alerts = excluded.alerts,
       updated_at = excluded.updated_at`,
    [orgId, s.capMinor, s.alerts ? 1 : 0, now],
  );

/** Claims one alert of the period; true only for the call that inserted it. */
export async function claimAlert(
  db: D1Database,
  orgId: string,
  periodStart: number,
  threshold: number,
  now: number,
): Promise<boolean> {
  const { changes } = await run(
    db,
    'INSERT OR IGNORE INTO billing_overage_alerts (org_id, period_start, threshold, sent_at) VALUES (?, ?, ?, ?)',
    [orgId, periodStart, threshold, now],
  );
  return changes === 1;
}

/** The highest alert sent this period; 0 when none. */
export async function reachedThreshold(
  db: D1Database,
  orgId: string,
  periodStart: number,
): Promise<number> {
  const row = await first<{ top: number | null }>(
    db,
    'SELECT MAX(threshold) AS top FROM billing_overage_alerts WHERE org_id = ? AND period_start = ?',
    [orgId, periodStart],
  );
  return row?.top ?? 0;
}
