import { all, batch, first, run, stmt } from '../../platform/db.ts';

export type RunKind = 'create' | 'modify';

/** Every closing status. `queued` and `running` are the open ones. */
export type RunOutcome =
  | 'done'
  | 'proposal'
  | 'question'
  | 'cancelled'
  | 'capped'
  | 'refused'
  | 'upstream_error'
  | 'failed'
  | 'killed'
  | 'crashed';
export type RunStatus = 'queued' | 'running' | RunOutcome;

export interface RunRow {
  id: string;
  orgId: string;
  threadId: string;
  kind: RunKind;
  status: RunStatus;
  operationId: string | null;
  reservedCredits: number;
  creditsCharged: number;
  costMicros: number;
  turns: number;
  freeBucket: boolean;
  platformMonth: string;
  startedAt: number;
  endedAt: number | null;
}

interface RawRun {
  id: string;
  org_id: string;
  thread_id: string;
  kind: RunKind;
  status: RunStatus;
  operation_id: string | null;
  reserved_credits: number;
  credits_charged: number;
  cost_micros: number;
  turns: number;
  free_bucket: number;
  platform_month: string;
  started_at: number;
  ended_at: number | null;
}

const COLS = `id, org_id, thread_id, kind, status, operation_id, reserved_credits, credits_charged,
  cost_micros, turns, free_bucket, platform_month, started_at, ended_at`;

const toRun = (r: RawRun): RunRow => ({
  id: r.id,
  orgId: r.org_id,
  threadId: r.thread_id,
  kind: r.kind,
  status: r.status,
  operationId: r.operation_id,
  reservedCredits: r.reserved_credits,
  creditsCharged: r.credits_charged,
  costMicros: r.cost_micros,
  turns: r.turns,
  freeBucket: r.free_bucket === 1,
  platformMonth: r.platform_month,
  startedAt: r.started_at,
  endedAt: r.ended_at,
});

export const OPEN = "('queued', 'running')";

/** What the single reservation statement needs, resolved by `reserve.ts`. */
export interface ReserveInput {
  id: string;
  orgId: string;
  userId: string;
  kind: RunKind;
  thread: { id: string; targetKind: 'new' | 'template' | 'pass'; targetId: string | null };
  principal: string | null;
  idempotencyKey: string | null;
  operationId: string | null;
  reserved: number;
  platformMonth: string;
  freeBucket: boolean;
  enabled: boolean;
  capMicros: number;
  freeCapMicros: number;
  /** Platform spend past which only orgs whose own month draw is below `heavyMicros` may start a run. */
  reserveMicros: number;
  heavyMicros: number;
  concurrency: number;
  dailyMax: number;
  orgMonth: string;
  localDay: string;
  now: number;
}

/** Platform spend of a month: open runs count their reservation (or more), closed ones their real cost. */
const platformSum = (month: string, free: boolean, p: Bind, org?: string): string =>
  `(SELECT COALESCE(SUM(CASE WHEN r.status IN ${OPEN} THEN MAX(r.reserved_credits * 10000, r.cost_micros)
      ELSE r.cost_micros END), 0) FROM ai_runs r
    WHERE r.platform_month = ${p(month)}${free ? ' AND r.free_bucket = 1' : ''}${org ? ` AND r.org_id = ${org}` : ''})`;

type Bind = (value: string | number | null) => string;

/**
 * The reservation: one conditional insert, then the thread row only when the run row exists. D1 runs the
 * batch in order, so two requests cannot both pass a check the other has not yet counted. Returns the
 * insert's `changes` (0 = refused) and throws a D1 unique error when the org already has an open run.
 * A switched-off check (kill switch, free bucket) is built into the text, not bound.
 */
export async function insertRunIfAllowed(db: D1Database, i: ReserveInput): Promise<number> {
  const params: (string | number | null)[] = [];
  const p: Bind = (value) => {
    params.push(value);
    return `?${params.length}`;
  };
  const need = p(i.reserved * 10_000);
  const credits = p(i.reserved);
  const org = p(i.orgId);
  const open = `(SELECT COALESCE(SUM(r.reserved_credits), 0) FROM ai_runs r WHERE r.org_id = ${org} AND r.status IN ${OPEN})`;
  const used = (day: string) =>
    `(SELECT COALESCE(SUM(u.quantity), 0) FROM usage_daily u WHERE u.org_id = ${org} AND u.meter = 'ai_credits' AND ${day})`;
  const checks = [
    `${platformSum(i.platformMonth, false, p)} + ${need} <= ${p(i.capMicros)}`,
    `(${platformSum(i.platformMonth, false, p)} + ${need} <= ${p(i.reserveMicros)}
      OR ${platformSum(i.platformMonth, false, p, org)} < ${p(i.heavyMicros)})`,
    `(SELECT COUNT(*) FROM ai_runs r WHERE r.org_id = ${org} AND r.status IN ${OPEN}) < ${p(i.concurrency)}`,
    `${used(`u.local_day >= ${p(`${i.orgMonth}-01`)} AND u.local_day < ${p(`${i.orgMonth}-32`)}`)} + ${open} + ${credits}
      <= COALESCE((SELECT CASE json_type(v.value) WHEN 'integer' THEN CAST(v.value AS INTEGER) END
        FROM org_entitlement_values v WHERE v.org_id = ${org} AND v.key = 'ai.credits'), 0)`,
    `${used(`u.local_day = ${p(i.localDay)}`)} + ${open} + ${credits} <= ${p(i.dailyMax)}`,
  ];
  if (!i.enabled) checks.push('false');
  if (i.freeBucket)
    checks.push(`${platformSum(i.platformMonth, true, p)} + ${need} <= ${p(i.freeCapMicros)}`);
  const insert = stmt(
    db,
    `INSERT INTO ai_runs (id, org_id, thread_id, kind, status, principal, idempotency_key, operation_id,
       reserved_credits, free_bucket, platform_month, started_at, updated_at)
     SELECT ${p(i.id)}, ${org}, ${p(i.thread.id)}, ${p(i.kind)}, 'queued', ${p(i.principal)}, ${p(i.idempotencyKey)},
       ${p(i.operationId)}, ${credits}, ${p(i.freeBucket ? 1 : 0)}, ${p(i.platformMonth)}, ${p(i.now)}, ${p(i.now)}
     WHERE ${checks.join('\n       AND ')}
       AND NOT EXISTS (SELECT 1 FROM ai_threads t WHERE t.id = ${p(i.thread.id)}
         AND (t.org_id <> ${org} OR t.created_by <> ${p(i.userId)}))`,
    params,
  );
  const thread = stmt(
    db,
    `INSERT INTO ai_threads (id, org_id, created_by, target_kind, target_id, created_at, last_activity_at)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?6 WHERE changes() > 0
     ON CONFLICT (id) DO UPDATE SET last_activity_at = excluded.last_activity_at
       WHERE ai_threads.org_id = excluded.org_id`,
    [i.thread.id, i.orgId, i.userId, i.thread.targetKind, i.thread.targetId, i.now],
  );
  const [inserted] = await batch(db, [insert, thread]);
  return inserted?.meta.changes ?? 0;
}

/** A thread that exists for another org or another creator: no run may attach to it. */
export async function threadIsForeign(
  db: D1Database,
  orgId: string,
  userId: string,
  threadId: string,
): Promise<boolean> {
  const row = await first<{ org_id: string; created_by: string }>(
    db,
    'SELECT org_id, created_by FROM ai_threads WHERE id = ?',
    [threadId],
  );
  return row !== null && (row.org_id !== orgId || row.created_by !== userId);
}

export async function getRun(db: D1Database, orgId: string, id: string): Promise<RunRow | null> {
  const row = await first<RawRun>(db, `SELECT ${COLS} FROM ai_runs WHERE org_id = ? AND id = ?`, [
    orgId,
    id,
  ]);
  return row ? toRun(row) : null;
}

/** queued -> running. False when the run is not queued. */
export async function startRun(
  db: D1Database,
  orgId: string,
  id: string,
  now: number,
): Promise<boolean> {
  const { changes } = await run(
    db,
    "UPDATE ai_runs SET status = 'running', updated_at = ? WHERE org_id = ? AND id = ? AND status = 'queued'",
    [now, orgId, id],
  );
  return changes === 1;
}

/**
 * The pass version this run's apply wrote: the audit row joins the pass write's batch, so it is there
 * exactly when the write landed, and no other writer's revision can be mistaken for it.
 */
export async function passVersionWrittenByRun(
  db: D1Database,
  orgId: string,
  passId: string,
  runId: string,
): Promise<number | null> {
  const row = await first<{ revision: number | null }>(
    db,
    `SELECT json_extract(detail, '$.revision') AS revision FROM audit_log
     WHERE org_id = ? AND action = 'assistant.apply' AND target_type = 'pass' AND target_id = ?
       AND json_extract(detail, '$.runId') = ?
     ORDER BY id DESC LIMIT 1`,
    [orgId, passId, runId],
  );
  return row?.revision ?? null;
}

/** Open runs with no step since `before` (each phase change bumps `updated_at`): the Workflow that owned them is gone. */
export async function listStuckRuns(
  db: D1Database,
  before: number,
  limit: number,
): Promise<{ orgId: string; id: string }[]> {
  const rows = await all<{ org_id: string; id: string }>(
    db,
    `SELECT org_id, id FROM ai_runs WHERE status IN ${OPEN} AND updated_at < ? ORDER BY updated_at LIMIT ?`,
    [before, limit],
  );
  return rows.map((r) => ({ orgId: r.org_id, id: r.id }));
}
