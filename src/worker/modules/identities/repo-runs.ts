import { all, batch, first, run, stmt } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmtWhere } from '../audit/repo.ts';
import type { AuditEntry } from '../audit/types.ts';

export type RunKind = 'provision' | 'rotate' | 'revoke';
export type RunState = 'queued' | 'running' | 'waiting' | 'succeeded' | 'failed' | 'cancelled';

export interface RunRow {
  id: string;
  org_id: string | null;
  kind: RunKind;
  target_type: 'identity' | 'org' | 'wallet_credential' | 'brand';
  target_id: string;
  state: RunState;
  step: string | null;
  attempt: number;
  waiting_for: string | null;
  csr_pubkey_sha256: string | null;
  external_ref: string | null;
  error_code: string | null;
  created_by: string | null;
  created_at: number;
  updated_at: number;
  finished_at: number | null;
  brand_id: string | null;
}

const COLUMNS = `id, org_id, kind, target_type, target_id, state, step, attempt, waiting_for,
  csr_pubkey_sha256, external_ref, error_code, created_by, created_at, updated_at, finished_at, brand_id`;

export const OPEN_STATES = "('queued', 'running', 'waiting')";

export function getRun(
  db: D1Database,
  id: string,
  provider: 'apple' | 'google' = 'apple',
): Promise<RunRow | null> {
  return first<RunRow>(db, `SELECT ${COLUMNS} FROM identity_runs WHERE id = ? AND provider = ?`, [
    id,
    provider,
  ]);
}

export function findOpenRun(
  db: D1Database,
  targetType: RunRow['target_type'],
  targetId: string,
  kind: RunKind,
): Promise<RunRow | null> {
  return first<RunRow>(
    db,
    `SELECT ${COLUMNS} FROM identity_runs
     WHERE target_type = ? AND target_id = ? AND kind = ? AND state IN ${OPEN_STATES}`,
    [targetType, targetId, kind],
  );
}

export function latestRun(
  db: D1Database,
  targetType: RunRow['target_type'],
  targetId: string,
  kind: RunKind,
): Promise<RunRow | null> {
  return first<RunRow>(
    db,
    `SELECT ${COLUMNS} FROM identity_runs WHERE target_type = ? AND target_id = ? AND kind = ?
     ORDER BY created_at DESC, id DESC LIMIT 1`,
    [targetType, targetId, kind],
  );
}

export interface NewRun {
  id: string;
  /** Default `apple`. */
  provider?: 'apple' | 'google';
  orgId: string | null;
  /** The brand a provision run is for; null is the organization itself. */
  brandId?: string | null;
  kind: RunKind;
  targetType: RunRow['target_type'];
  targetId: string;
  createdBy: string | null;
  ref: Record<string, unknown>;
  now: number;
  /** Audit row committed in the same batch, only when the insert created the run. */
  audit?: { ctx: Pick<ServiceContext, 'clock' | 'requestId' | 'via'>; entry: AuditEntry };
}

/** False when an open run for the same target and kind already holds the unique index. */
export async function insertRun(db: D1Database, r: NewRun): Promise<boolean> {
  const insert = stmt(
    db,
    `INSERT OR IGNORE INTO identity_runs
       (id, org_id, brand_id, provider, kind, target_type, target_id, state, external_ref, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?)`,
    [
      r.id,
      r.orgId,
      r.brandId ?? null,
      r.provider ?? 'apple',
      r.kind,
      r.targetType,
      r.targetId,
      JSON.stringify(r.ref),
      r.createdBy,
      r.now,
      r.now,
    ],
  );
  const results = await batch(db, [
    insert,
    ...(r.audit
      ? [
          auditStmtWhere(
            db,
            r.audit.ctx,
            r.audit.entry,
            'EXISTS (SELECT 1 FROM identity_runs WHERE id = ?)',
            [r.id],
          ),
        ]
      : []),
  ]);
  return (results[0]?.meta.changes ?? 0) === 1;
}

/** Enters a step. False when the run is no longer open (cancelled or finished elsewhere). */
export async function enterStep(db: D1Database, id: string, step: string, now: number) {
  const { changes } = await run(
    db,
    `UPDATE identity_runs SET step = ?, state = 'running', waiting_for = NULL, attempt = attempt + 1, updated_at = ?
     WHERE id = ? AND state IN ${OPEN_STATES}`,
    [step, now, id],
  );
  return changes === 1;
}

/** With `attempt`, only the holder of that claim may park the run. False when no row changed. */
export async function parkRun(
  db: D1Database,
  id: string,
  waitingFor: string,
  now: number,
  attempt?: number,
) {
  const { changes } = await run(
    db,
    `UPDATE identity_runs SET state = 'waiting', waiting_for = ?, updated_at = ?
     WHERE id = ? AND state IN ${OPEN_STATES}${attempt === undefined ? '' : ' AND attempt = ?'}`,
    attempt === undefined ? [waitingFor, now, id] : [waitingFor, now, id, attempt],
  );
  return changes === 1;
}

/** Merges `patch` into the run's `external_ref` (RFC 7396), so a retried step never loses earlier facts. */
export async function patchRunRef(
  db: D1Database,
  id: string,
  patch: Record<string, unknown>,
  now: number,
  pubkeySha256?: string,
  attempt?: number,
) {
  await run(
    db,
    `UPDATE identity_runs
     SET external_ref = json_patch(COALESCE(external_ref, '{}'), ?), updated_at = ?,
         csr_pubkey_sha256 = COALESCE(?, csr_pubkey_sha256)
     WHERE id = ?${attempt === undefined ? '' : ' AND attempt = ?'}`,
    attempt === undefined
      ? [JSON.stringify(patch), now, pubkeySha256 ?? null, id]
      : [JSON.stringify(patch), now, pubkeySha256 ?? null, id, attempt],
  );
}

/** False when the run was not open for this claim, so the caller no longer owns it. */
export async function finishRun(
  db: D1Database,
  id: string,
  state: 'succeeded' | 'failed',
  errorCode: string | null,
  now: number,
  attempt?: number,
) {
  const { changes } = await run(
    db,
    `UPDATE identity_runs SET state = ?, error_code = ?, waiting_for = NULL, updated_at = ?, finished_at = ?
     WHERE id = ? AND state IN ${OPEN_STATES}${attempt === undefined ? '' : ' AND attempt = ?'}`,
    attempt === undefined
      ? [state, errorCode, now, now, id]
      : [state, errorCode, now, now, id, attempt],
  );
  return changes === 1;
}

/** Closes a run `failed` and writes `entry` in the same batch, only when this call closed it. */
export async function failRunAudited(
  db: D1Database,
  ctx: Pick<ServiceContext, 'clock' | 'requestId' | 'via'>,
  id: string,
  errorCode: string,
  entry: AuditEntry,
): Promise<void> {
  const now = ctx.clock.now();
  await batch(db, [
    stmt(
      db,
      `UPDATE identity_runs SET state = 'failed', error_code = ?, waiting_for = NULL, updated_at = ?, finished_at = ?
       WHERE id = ? AND state IN ${OPEN_STATES}`,
      [errorCode, now, now, id],
    ),
    // Immediately follows the UPDATE whose changes() it observes.
    auditStmtWhere(db, ctx, entry, 'changes() = 1', []),
  ]);
}

/** Which (org, brand) holds a handle: undefined when free, `orgId` null for a platform-reserved one. */
export async function handleOwner(
  db: D1Database,
  handle: string,
): Promise<{ orgId: string | null; brandId: string | null } | undefined> {
  const row = await first<{ org_id: string | null; brand_id: string | null }>(
    db,
    'SELECT org_id, brand_id FROM identity_handles WHERE handle = ?',
    [handle],
  );
  return row ? { orgId: row.org_id, brandId: row.brand_id } : undefined;
}

/** The newest run that worked on this certificate row. */
export function runByCert(db: D1Database, certId: string) {
  return first<{ external_ref: string | null; csr_pubkey_sha256: string | null }>(
    db,
    `SELECT external_ref, csr_pubkey_sha256 FROM identity_runs
     WHERE json_extract(external_ref, '$.certId') = ? ORDER BY created_at DESC, id DESC LIMIT 1`,
    [certId],
  );
}

export interface RunQuery {
  orgId?: string | undefined;
  targetId?: string | undefined;
  after?: string | undefined;
  limit: number;
}

/** Newest first, one page after the `after` id. */
export function pageRuns(db: D1Database, q: RunQuery): Promise<RunRow[]> {
  const where = ["provider = 'apple'"];
  const params: (string | number)[] = [];
  if (q.orgId) {
    where.push('org_id = ?');
    params.push(q.orgId);
  }
  if (q.targetId) {
    where.push('target_id = ?');
    params.push(q.targetId);
  }
  if (q.after) {
    where.push('(created_at, id) < (SELECT created_at, id FROM identity_runs WHERE id = ?)');
    params.push(q.after);
  }
  return all<RunRow>(
    db,
    `SELECT ${COLUMNS} FROM identity_runs WHERE ${where.join(' AND ')}
     ORDER BY created_at DESC, id DESC LIMIT ?`,
    [...params, q.limit],
  );
}

/** The state of the newest run per `identity:<id>`, `org:<id>` and `brand:<id>` key, for the targets asked about. */
export async function latestRunStates(
  db: D1Database,
  identityIds: readonly string[],
  orgIds: readonly string[],
  brandIds: readonly string[] = [],
): Promise<Map<string, RunState>> {
  const ids = [...new Set([...identityIds, ...orgIds, ...brandIds])];
  const states = new Map<string, RunState>();
  if (ids.length === 0) return states;
  const rows = await all<{ target_type: string; target_id: string; state: RunState }>(
    db,
    `SELECT target_type, target_id, state FROM identity_runs
     WHERE provider = 'apple' AND target_id IN (${ids.map(() => '?').join(', ')})
     ORDER BY created_at, id`,
    ids,
  );
  for (const r of rows) states.set(`${r.target_type}:${r.target_id}`, r.state);
  return states;
}

/** Closes an open run. The Workflow instance sees it at its next step and stops. */
export async function cancelRunRow(db: D1Database, id: string, now: number): Promise<boolean> {
  const { changes } = await run(
    db,
    `UPDATE identity_runs SET state = 'cancelled', waiting_for = NULL, updated_at = ?, finished_at = ?
     WHERE id = ? AND state IN ${OPEN_STATES}`,
    [now, now, id],
  );
  return changes === 1;
}
