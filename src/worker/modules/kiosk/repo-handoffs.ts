import type { Mode } from '../../../shared/contracts/common.ts';
import { all, batch, first, run, stmt } from '../../platform/db.ts';

export interface NewHandoff {
  id: string;
  tokenHash: string;
  orgId: string;
  mode: Mode;
  passId: string;
  scannerId: string;
  createdAt: number;
  expiresAt: number;
}

/** One open handoff per pass: earlier open ones are revoked in the same batch as the insert. */
export async function insertHandoff(db: D1Database, h: NewHandoff): Promise<void> {
  await batch(db, [
    stmt(
      db,
      'UPDATE scan_kiosk_handoffs SET revoked_at = ? WHERE pass_id = ? AND opened_at IS NULL AND revoked_at IS NULL',
      [h.createdAt, h.passId],
    ),
    stmt(
      db,
      `INSERT INTO scan_kiosk_handoffs (id, token_hash, org_id, mode, pass_id, scanner_id, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [h.id, h.tokenHash, h.orgId, h.mode, h.passId, h.scannerId, h.createdAt, h.expiresAt],
    ),
  ]);
}

/** Idempotent: an already revoked or opened handoff of this kiosk still counts as found. Returns whether the kiosk owns it. */
export async function revokeHandoff(
  db: D1Database,
  scope: { id: string; orgId: string; mode: Mode; scannerId: string },
  now: number,
): Promise<boolean> {
  const { changes } = await run(
    db,
    `UPDATE scan_kiosk_handoffs SET revoked_at = COALESCE(revoked_at, ?)
     WHERE id = ? AND org_id = ? AND mode = ? AND scanner_id = ?`,
    [now, scope.id, scope.orgId, scope.mode, scope.scannerId],
  );
  return changes > 0;
}

export interface OpenedHandoff {
  id: string;
  passId: string;
  orgId: string;
  scannerId: string;
}

/**
 * The single use: one conditional UPDATE, so two concurrent opens give one winner. A voided or deleted
 * pass and an inactive org never match, so a refused open does not burn the link.
 */
export const openHandoff = (
  db: D1Database,
  tokenHash: string,
  now: number,
): Promise<{ id: string; pass_id: string; org_id: string; scanner_id: string } | null> =>
  first(
    db,
    `UPDATE scan_kiosk_handoffs SET opened_at = ?
     WHERE token_hash = ? AND opened_at IS NULL AND revoked_at IS NULL AND expires_at > ?
       AND EXISTS (SELECT 1 FROM passes p JOIN orgs o ON o.id = p.org_id
                   WHERE p.id = scan_kiosk_handoffs.pass_id AND p.status = 'active'
                     AND p.deleted_at IS NULL AND p.test_data_quarantined = 0 AND o.status = 'active')
     RETURNING id, pass_id, org_id, scanner_id`,
    [now, tokenHash, now],
  );

export const handoffPass = (db: D1Database, passId: string) =>
  first<{ id: string; org_id: string; download_token: string }>(
    db,
    'SELECT id, org_id, download_token FROM passes WHERE id = ?',
    [passId],
  );

/** Handoffs of this kiosk opened after `since`, oldest first. */
export const openedSince = (db: D1Database, scannerId: string, since: number, limit: number) =>
  all<{ id: string; at: number }>(
    db,
    `SELECT id, opened_at AS at FROM scan_kiosk_handoffs
     WHERE scanner_id = ? AND opened_at > ? ORDER BY opened_at, id LIMIT ?`,
    [scannerId, since, limit],
  );

/** The kiosk's own help requests that changed after `since`: raised, claimed, decided or used. */
export const helpChangedSince = (
  db: D1Database,
  scanner: { id: string; orgId: string; mode: Mode },
  since: number,
  limit: number,
) =>
  all<{ id: string; at: number }>(
    db,
    `SELECT id, MAX(raised_at, COALESCE(claimed_at, 0), COALESCE(decided_at, 0), COALESCE(used_at, 0)) AS at
     FROM scan_help_requests
     WHERE requester_scanner_id = ? AND org_id = ? AND mode = ?
       AND MAX(raised_at, COALESCE(claimed_at, 0), COALESCE(decided_at, 0), COALESCE(used_at, 0)) > ?
     ORDER BY at, id LIMIT ?`,
    [scanner.id, scanner.orgId, scanner.mode, since, limit],
  );
