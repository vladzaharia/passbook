import type { Mode } from '../../../shared/contracts/common.ts';
import { all, first, run, stmt } from '../../platform/db.ts';

export type CheckClosed =
  | 'complete'
  | 'voided'
  | 'no_pass'
  | 'inactive'
  | 'desk_admitted'
  | 'failed'
  | 'voiding';

export interface WalkInCheck {
  id: string;
  orgId: string;
  scannerId: string;
  idempotencyKey: string;
  required: number;
  createdAt: number;
  /** An earlier run claimed it and its void failed. */
  claimed?: boolean;
}

const OPEN = "(closed_reason IS NULL OR closed_reason = 'voiding')";

/** Written before the pass exists; a retry of the same key keeps the first row, except one the sweep closed with no pass. */
export async function insertCheck(db: D1Database, c: WalkInCheck & { mode: Mode }): Promise<void> {
  await run(
    db,
    `INSERT INTO kiosk_walk_in_checks (id, org_id, mode, scanner_id, idempotency_key, required, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (scanner_id, idempotency_key) DO UPDATE
       SET created_at = excluded.created_at, closed_at = NULL, closed_reason = NULL, attempts = 0, last_error_code = NULL
       WHERE kiosk_walk_in_checks.pass_id IS NULL AND kiosk_walk_in_checks.closed_reason = 'no_pass'`,
    [c.id, c.orgId, c.mode, c.scannerId, c.idempotencyKey, c.required, c.createdAt],
  );
}

/** Closes a walk-in's check as complete; goes in the same batch as the acceptances. */
export const closeCompleteStmt = (
  db: D1Database,
  q: { orgId: string; scannerId: string; key: string; passId: string; at: number },
): D1PreparedStatement =>
  stmt(
    db,
    `UPDATE kiosk_walk_in_checks SET closed_at = ?, closed_reason = 'complete', pass_id = ?
      WHERE org_id = ? AND scanner_id = ? AND idempotency_key = ? AND closed_at IS NULL`,
    [q.at, q.passId, q.orgId, q.scannerId, q.key],
  );

/** Orgs that hold an open check created before `before`. */
export async function orgsWithDueChecks(
  db: D1Database,
  q: { before: number; limit: number },
): Promise<string[]> {
  const rows = await all<{ org_id: string }>(
    db,
    `SELECT DISTINCT org_id FROM kiosk_walk_in_checks
      WHERE ${OPEN} AND created_at < ? ORDER BY org_id LIMIT ?`,
    [q.before, q.limit],
  );
  return rows.map((r) => r.org_id);
}

export async function dueChecks(
  db: D1Database,
  q: { orgId: string; before: number; limit: number },
): Promise<WalkInCheck[]> {
  const rows = await all<{
    id: string;
    org_id: string;
    scanner_id: string;
    idempotency_key: string;
    required: number;
    created_at: number;
    closed_reason: string | null;
  }>(
    db,
    `SELECT id, org_id, scanner_id, idempotency_key, required, created_at, closed_reason FROM kiosk_walk_in_checks
      WHERE ${OPEN} AND created_at < ? AND org_id = ? ORDER BY created_at, id LIMIT ?`,
    [q.before, q.orgId, q.limit],
  );
  return rows.map((r) => ({
    id: r.id,
    orgId: r.org_id,
    scannerId: r.scanner_id,
    idempotencyKey: r.idempotency_key,
    required: r.required,
    createdAt: r.created_at,
    claimed: r.closed_reason === 'voiding',
  }));
}

export async function closeCheck(
  db: D1Database,
  q: { id: string; orgId: string; reason: CheckClosed; at: number; passId?: string },
): Promise<void> {
  const [set, bind] = q.passId === undefined ? ['', [] as string[]] : [', pass_id = ?', [q.passId]];
  await run(
    db,
    `UPDATE kiosk_walk_in_checks SET closed_at = ?, closed_reason = ?${set} WHERE id = ? AND org_id = ? AND ${OPEN}`,
    [q.at, q.reason, ...bind, q.id, q.orgId],
  );
}

/** Counts a failed void; returns the attempts so far. */
export async function recordAttempt(
  db: D1Database,
  q: { id: string; orgId: string; code: string },
): Promise<number> {
  const row = await first<{ attempts: number }>(
    db,
    `UPDATE kiosk_walk_in_checks SET attempts = attempts + 1, last_error_code = ?
      WHERE id = ? AND org_id = ? AND ${OPEN} RETURNING attempts`,
    [q.code, q.id, q.orgId],
  );
  return row?.attempts ?? 0;
}

/** Takes the void: true when this run closed the check as 'voiding' and fewer than `required` acceptances stand. */
export async function claimVoid(
  db: D1Database,
  q: { id: string; orgId: string; passId: string; required: number; at: number },
): Promise<boolean> {
  const row = await first<{ id: string }>(
    db,
    `UPDATE kiosk_walk_in_checks SET closed_at = ?, closed_reason = 'voiding', pass_id = ?
      WHERE id = ? AND org_id = ? AND closed_reason IS NULL
        AND (SELECT COUNT(*) FROM scan_agreement_acceptances WHERE org_id = ? AND pass_id = ?) < ?
      RETURNING id`,
    [q.at, q.passId, q.id, q.orgId, q.orgId, q.passId, q.required],
  );
  return row !== null;
}

export async function acceptanceCount(
  db: D1Database,
  orgId: string,
  passId: string,
): Promise<number> {
  const row = await first<{ n: number }>(
    db,
    'SELECT COUNT(*) AS n FROM scan_agreement_acceptances WHERE org_id = ? AND pass_id = ?',
    [orgId, passId],
  );
  return row?.n ?? 0;
}

/** True when any scan of the pass was admitted: the desk checked the guest in after "see desk". */
export async function hasOkScan(db: D1Database, orgId: string, passId: string): Promise<boolean> {
  return (
    (await first(
      db,
      "SELECT 1 FROM scans WHERE org_id = ? AND pass_id = ? AND outcome = 'ok' AND undone_by IS NULL LIMIT 1",
      [orgId, passId],
    )) !== null
  );
}

/** True when the sweep's kiosk audit row for this pass exists. */
export async function hasVoidAudit(
  db: D1Database,
  orgId: string,
  passId: string,
): Promise<boolean> {
  return (
    (await first(
      db,
      "SELECT 1 FROM audit_log WHERE org_id = ? AND action = 'kiosk.walk_in_void' AND target_id = ? LIMIT 1",
      [orgId, passId],
    )) !== null
  );
}
