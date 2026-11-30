import { all, first } from '../../platform/db.ts';

export interface OrgSpend {
  orgId: string;
  name: string;
  credits: number;
  micros: number;
}

/** The orgs that spent most in a platform month (real cost), highest first, in one query. */
export const topSpenders = (db: D1Database, month: string, limit: number) =>
  all<OrgSpend>(
    db,
    `SELECT r.org_id AS orgId, COALESCE(o.name, r.org_id) AS name,
            SUM(r.credits_charged) AS credits, SUM(r.cost_micros) AS micros
     FROM ai_runs r LEFT JOIN orgs o ON o.id = r.org_id
     WHERE r.platform_month = ?
     GROUP BY r.org_id ORDER BY micros DESC, r.org_id LIMIT ?`,
    [month, limit],
  );

/** Real cost per UTC hour of the month; the caller folds hours into zone days. */
export const hourlySpend = (db: D1Database, month: string) =>
  all<{ hour: number; micros: number }>(
    db,
    `SELECT started_at / 3600000 AS hour, SUM(cost_micros) AS micros
     FROM ai_runs WHERE platform_month = ? GROUP BY hour HAVING micros > 0 ORDER BY hour`,
    [month],
  );

export async function monthCounts(db: D1Database, month: string) {
  const row = await first<{ runs: number; credits: number }>(
    db,
    `SELECT COUNT(*) AS runs, COALESCE(SUM(credits_charged), 0) AS credits
     FROM ai_runs WHERE platform_month = ?`,
    [month],
  );
  return { runs: row?.runs ?? 0, credits: row?.credits ?? 0 };
}

/** The latest settings change that switched `ai.enabled` off, with the actor's email when it was a user. */
export const lastTurnedOff = (db: D1Database) =>
  first<{ at: number; by: string | null }>(
    db,
    `SELECT a.at AS at, COALESCE(u.primary_email, a.actor_id) AS by
     FROM audit_log a LEFT JOIN users u ON a.actor_type = 'user' AND u.id = a.actor_id
     WHERE a.action = 'settings.update' AND a.target_id = 'platform'
       AND json_extract(a.detail, '$.changes."ai.enabled".to') = 0
     ORDER BY a.at DESC, a.id DESC LIMIT 1`,
  );
