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

/** One open handoff per pass and per kiosk: earlier open ones are revoked in the same batch as the insert. */
export async function insertHandoff(db: D1Database, h: NewHandoff): Promise<void> {
  await batch(db, [
    stmt(
      db,
      'UPDATE scan_kiosk_handoffs SET revoked_at = ? WHERE (pass_id = ? OR scanner_id = ?) AND opened_at IS NULL AND revoked_at IS NULL',
      [h.createdAt, h.passId, h.scannerId],
    ),
    stmt(
      db,
      `INSERT INTO scan_kiosk_handoffs (id, token_hash, org_id, mode, pass_id, scanner_id, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [h.id, h.tokenHash, h.orgId, h.mode, h.passId, h.scannerId, h.createdAt, h.expiresAt],
    ),
  ]);
}

/** A replay may get a fresh link only for an active pass created after `since` whose link was never opened. */
export const mayReissue = async (
  db: D1Database,
  scope: { orgId: string; mode: Mode },
  passId: string,
  since: number,
): Promise<boolean> =>
  (await first(
    db,
    `SELECT 1 FROM passes p WHERE p.id = ? AND p.org_id = ? AND p.mode = ? AND p.status = 'active' AND p.created_at > ?
       AND NOT EXISTS (SELECT 1 FROM scan_kiosk_handoffs h WHERE h.pass_id = p.id AND h.opened_at IS NOT NULL)`,
    [passId, scope.orgId, scope.mode, since],
  )) !== null;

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

/** A link is live while unopened, unrevoked and unexpired, and its pass can still be shown to the holder. */
const LIVE = `h.opened_at IS NULL AND h.revoked_at IS NULL AND h.expires_at > ?
  AND EXISTS (SELECT 1 FROM passes p JOIN orgs o ON o.id = p.org_id
              WHERE p.id = h.pass_id AND p.org_id = h.org_id AND p.status = 'active'
                AND p.removed_at IS NULL AND p.deleted_at IS NULL AND p.test_data_quarantined = 0
                AND o.status = 'active'
                AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers t WHERE t.pass_id = p.id AND t.state = 'pending'))`;

/** The live link's pass, read without using the link: the caller reveals its token before `openHandoff`. */
export const peekHandoff = (db: D1Database, tokenHash: string, now: number) =>
  first<{
    id: string;
    pass_id: string;
    org_id: string;
    scanner_id: string;
    download_token: string;
  }>(
    db,
    `SELECT h.id, h.pass_id, h.org_id, h.scanner_id, (SELECT p.download_token FROM passes p WHERE p.id = h.pass_id) AS download_token
     FROM scan_kiosk_handoffs h WHERE h.token_hash = ? AND ${LIVE}`,
    [tokenHash, now],
  );

/**
 * The single use: one conditional UPDATE, so two concurrent opens give one winner. A voided, removed or
 * transferring pass and an inactive org never match, so a refused open does not burn the link.
 */
export const openHandoff = async (db: D1Database, id: string, now: number): Promise<boolean> =>
  (await first(
    db,
    `UPDATE scan_kiosk_handoffs AS h SET opened_at = ? WHERE h.id = ? AND ${LIVE} RETURNING id`,
    [now, id, now],
  )) !== null;

/** Handoffs of this kiosk opened after `since`, oldest first. */
/** A position in the merged event order: time, then id. An empty id means "everything at this time". */
export interface Position {
  at: number;
  id: string;
}

export const openedSince = (db: D1Database, scannerId: string, since: Position, limit: number) =>
  all<{ id: string; at: number }>(
    db,
    `SELECT id, opened_at AS at FROM scan_kiosk_handoffs
     WHERE scanner_id = ? AND (opened_at > ? OR (opened_at = ? AND id > ?)) ORDER BY opened_at, id LIMIT ?`,
    [scannerId, since.at, since.at, since.id, limit],
  );

/** The kiosk's own help requests that changed after `since`: raised, claimed, decided or used. */
export const helpChangedSince = (
  db: D1Database,
  scanner: { id: string; orgId: string; mode: Mode },
  since: Position,
  limit: number,
) =>
  all<{ id: string; at: number }>(
    db,
    `SELECT id, at FROM (
       SELECT id, MAX(raised_at, COALESCE(claimed_at, 0), COALESCE(decided_at, 0), COALESCE(used_at, 0)) AS at
       FROM scan_help_requests WHERE requester_scanner_id = ? AND org_id = ? AND mode = ?
     ) WHERE at > ? OR (at = ? AND id > ?) ORDER BY at, id LIMIT ?`,
    [scanner.id, scanner.orgId, scanner.mode, since.at, since.at, since.id, limit],
  );
