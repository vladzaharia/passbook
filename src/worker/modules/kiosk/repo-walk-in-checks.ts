import type { Mode } from '../../../shared/contracts/common.ts';
import { all, first, run, stmt } from '../../platform/db.ts';

export type CheckClosed =
  | 'complete'
  | 'voided'
  | 'no_pass'
  | 'inactive'
  | 'desk_admitted'
  | 'failed'
  | 'expired';

export interface WalkInCheck {
  id: string;
  orgId: string;
  scannerId: string;
  idempotencyKey: string;
  required: number;
  createdAt: number;
}

/** Written before the pass exists; a retry of the same key keeps the first row. */
export async function insertCheck(db: D1Database, c: WalkInCheck & { mode: Mode }): Promise<void> {
  await run(
    db,
    `INSERT OR IGNORE INTO kiosk_walk_in_checks (id, org_id, mode, scanner_id, idempotency_key, required, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [c.id, c.orgId, c.mode, c.scannerId, c.idempotencyKey, c.required, c.createdAt],
  );
}

/** Closes a walk-in's check as complete; goes in the same batch as the acceptances. */
export const closeCompleteStmt = (
  db: D1Database,
  q: { scannerId: string; key: string; passId: string; at: number },
): D1PreparedStatement =>
  stmt(
    db,
    `UPDATE kiosk_walk_in_checks SET closed_at = ?, closed_reason = 'complete', pass_id = ?
      WHERE scanner_id = ? AND idempotency_key = ? AND closed_at IS NULL`,
    [q.at, q.passId, q.scannerId, q.key],
  );

/** Orgs that hold an open check created before `before`. */
export async function orgsWithDueChecks(
  db: D1Database,
  q: { before: number; limit: number },
): Promise<string[]> {
  const rows = await all<{ org_id: string }>(
    db,
    `SELECT DISTINCT org_id FROM kiosk_walk_in_checks
      WHERE closed_at IS NULL AND created_at < ? ORDER BY org_id LIMIT ?`,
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
  }>(
    db,
    `SELECT id, org_id, scanner_id, idempotency_key, required, created_at FROM kiosk_walk_in_checks
      WHERE closed_at IS NULL AND created_at < ? AND org_id = ? ORDER BY created_at, id LIMIT ?`,
    [q.before, q.orgId, q.limit],
  );
  return rows.map((r) => ({
    id: r.id,
    orgId: r.org_id,
    scannerId: r.scanner_id,
    idempotencyKey: r.idempotency_key,
    required: r.required,
    createdAt: r.created_at,
  }));
}

export async function closeCheck(
  db: D1Database,
  q: { id: string; reason: CheckClosed; at: number; passId?: string },
): Promise<void> {
  const [set, bind] = q.passId === undefined ? ['', [] as string[]] : [', pass_id = ?', [q.passId]];
  await run(
    db,
    `UPDATE kiosk_walk_in_checks SET closed_at = ?, closed_reason = ?${set} WHERE id = ? AND closed_at IS NULL`,
    [q.at, q.reason, ...bind, q.id],
  );
}

/** Counts a failed void; returns the attempts so far. */
export async function recordAttempt(
  db: D1Database,
  q: { id: string; code: string },
): Promise<number> {
  const row = await first<{ attempts: number }>(
    db,
    `UPDATE kiosk_walk_in_checks SET attempts = attempts + 1, last_error_code = ?
      WHERE id = ? AND closed_at IS NULL RETURNING attempts`,
    [q.code, q.id],
  );
  return row?.attempts ?? 0;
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
      "SELECT 1 FROM scans WHERE org_id = ? AND pass_id = ? AND outcome = 'ok' LIMIT 1",
      [orgId, passId],
    )) !== null
  );
}
