import { all, first } from '../../platform/db.ts';
import { NOT_PERSONAL_ORG_SQL } from '../../platform/repo-own-personal.ts';

const KINDS = [
  'template_import',
  'bulk_reissue',
  'connection_sync',
  'broadcast',
  'pass_import',
] as const;

export interface WorkflowCount {
  kind: string;
  status: string;
  n: number;
}

/**
 * Counts per kind and status since a time; each branch is a range on workflow_runs_kind.
 * Rejected template uploads (IMPORT_INVALID) are the uploader's error, not platform health.
 */
export function workflowCounts(db: D1Database, since: number): Promise<WorkflowCount[]> {
  const sql = KINDS.map(
    () =>
      "SELECT kind, CASE WHEN error_code = 'IMPORT_INVALID' THEN 'rejected' ELSE status END AS status, count(*) AS n FROM workflow_runs WHERE kind = ? AND started_at >= ? GROUP BY kind, 2",
  ).join(' UNION ALL ');
  return all<WorkflowCount>(
    db,
    sql,
    KINDS.flatMap((kind) => [kind, since]),
  );
}

export interface WorkflowRunRow {
  instance_id: string;
  kind: (typeof KINDS)[number];
  org_id: string | null;
  target_id: string | null;
  status: 'queued' | 'running' | 'complete' | 'errored' | 'terminated';
  started_at: number;
  finished_at: number | null;
  error_code: string | null;
}

/** `forKey`: an org-less API key sees no run of a personal organization. */
export function recentWorkflowRuns(
  db: D1Database,
  limit: number,
  forKey = false,
): Promise<WorkflowRunRow[]> {
  const branch = `SELECT * FROM (SELECT instance_id, kind, org_id, target_id, status, started_at, finished_at, error_code
    FROM workflow_runs WHERE kind = ?${forKey ? ` AND (org_id IS NULL OR ${NOT_PERSONAL_ORG_SQL})` : ''} ORDER BY started_at DESC LIMIT ?)`;
  return all<WorkflowRunRow>(
    db,
    `${KINDS.map(() => branch).join(' UNION ALL ')} ORDER BY started_at DESC LIMIT ?`,
    [...KINDS.flatMap((kind) => [kind, limit]), limit],
  );
}

/** Latest break-glass sign-in, through the audit_target index. */
export async function lastBreakglassUse(db: D1Database): Promise<number | null> {
  const row = await first<{ at: number }>(
    db,
    `SELECT at FROM audit_log
     WHERE target_type = 'user'
       AND target_id = (SELECT user_id FROM auth_identities WHERE provider = 'breakglass' AND subject = 'breakglass')
       AND action = 'auth.breakglass_used'
     ORDER BY at DESC LIMIT 1`,
  );
  return row?.at ?? null;
}

export interface ConnectionHealthRow {
  health: string;
  enabled: number;
  n: number;
}

/** Connections are few per deployment; this reads the whole (small) table once. */
export function connectionHealthCounts(db: D1Database): Promise<ConnectionHealthRow[]> {
  return all<ConnectionHealthRow>(
    db,
    'SELECT health, enabled, count(*) AS n FROM connections GROUP BY health, enabled',
  );
}

export interface UnhealthyConnection {
  id: string;
  org_id: string;
  name: string;
  health: string;
  consecutive_failures: number;
}

export function unhealthyConnections(
  db: D1Database,
  limit: number,
): Promise<UnhealthyConnection[]> {
  return all<UnhealthyConnection>(
    db,
    `SELECT id, org_id, name, health, consecutive_failures FROM connections
     WHERE enabled = 1 AND health IN ('degraded', 'failing') LIMIT ?`,
    [limit],
  );
}

/**
 * Staff and personal badge PINs whose hash was made under MAC root `version` (a NULL column is `oldest`, the
 * evidence root), and, when `now` is given, the unexpired badge setup codes made under it.
 */
export async function staffPinsOnRoot(
  db: D1Database,
  version: number,
  oldest: number,
  now?: number,
): Promise<number> {
  const codes =
    now === undefined
      ? 0
      : ((
          await first<{ n: number }>(
            db,
            `SELECT count(*) AS n FROM scan_staff_badges
             WHERE setup_code_hash IS NOT NULL AND setup_expires_at > ? AND setup_mac_version = ?`,
            [now, version],
          )
        )?.n ?? 0);
  const row = await first<{ n: number }>(
    db,
    `SELECT coalesce(sum((COALESCE(pin_mac_version, ?1) = ?2)
       + (badge_pin_hash IS NOT NULL AND COALESCE(badge_pin_mac_version, ?1) = ?2)), 0) AS n
     FROM scan_staff`,
    [oldest, version],
  );
  return (row?.n ?? 0) + codes;
}

/** Whether the credential-reference keyset is initialized (a fresh install has none to check). */
export async function keysetInitialized(db: D1Database): Promise<boolean> {
  const row = await first<{ n: number }>(db, 'SELECT count(*) AS n FROM credential_ref_keyset');
  return (row?.n ?? 0) > 0;
}

export interface ChannelApplyAttention {
  id: string;
  state: 'pending' | 'running' | 'failed';
  error_code: string | null;
}

/** Channel-apply runs needing a look: failed lately, pending long past due, or running without progress. */
export function channelApplyAttention(
  db: D1Database,
  limits: { failedSince: number; pendingDueBefore: number; runningIdleBefore: number },
): Promise<ChannelApplyAttention[]> {
  return all<ChannelApplyAttention>(
    db,
    `SELECT id, state, error_code FROM channel_apply_runs
     WHERE (state = 'failed' AND finished_at >= ?)
        OR (state = 'pending' AND due_at < ? AND NOT EXISTS (SELECT 1 FROM channel_apply_runs r
             WHERE r.org_id = channel_apply_runs.org_id AND r.mode = channel_apply_runs.mode
               AND r.template_id = channel_apply_runs.template_id AND r.state = 'running'))
        OR (state = 'running' AND updated_at < ?)
     ORDER BY id LIMIT 50`,
    [limits.failedSince, limits.pendingDueBefore, limits.runningIdleBefore],
  );
}

/** Which of `orgIds` are personal organizations. */
export async function personalOrgsAmong(db: D1Database, orgIds: string[]): Promise<Set<string>> {
  if (orgIds.length === 0) return new Set();
  const rows = await all<{ id: string }>(
    db,
    'SELECT id FROM orgs WHERE personal_user_id IS NOT NULL AND id IN (SELECT value FROM json_each(?))',
    [JSON.stringify([...new Set(orgIds)])],
  );
  return new Set(rows.map((r) => r.id));
}
