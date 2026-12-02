import { first, type SqlValue, stmt } from '../../platform/db.ts';

export type HandlePurpose = 'find' | 'leave' | 'code' | 'group' | 'staff' | 'admit';

export interface HandleRow {
  tokenHash: string;
  orgId: string;
  mode: 'live' | 'test';
  scannerId: string;
  passId: string;
  purpose: HandlePurpose;
  helpRequestId: string | null;
  createdAt: number;
  expiresAt: number;
}

export const insertHandleStmt = (db: D1Database, h: HandleRow): D1PreparedStatement =>
  stmt(
    db,
    `INSERT INTO scan_kiosk_handles
       (token_hash, org_id, mode, scanner_id, pass_id, purpose, help_request_id, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      h.tokenHash,
      h.orgId,
      h.mode,
      h.scannerId,
      h.passId,
      h.purpose,
      h.helpRequestId,
      h.createdAt,
      h.expiresAt,
    ],
  );

/** A device's lapsed handles go with its next issue: no sweep job needed. */
export const purgeLapsedStmt = (db: D1Database, scannerId: string, now: number) =>
  stmt(db, 'DELETE FROM scan_kiosk_handles WHERE scanner_id = ? AND expires_at <= ?', [
    scannerId,
    now,
  ]);

export interface UsedHandle {
  passId: string;
  purpose: HandlePurpose;
  helpRequestId: string | null;
}

/** One statement spends a handle: unused, unexpired, of this device and tenant, and of an accepted purpose. */
export async function spendHandle(
  db: D1Database,
  h: {
    tokenHash: string;
    orgId: string;
    mode: 'live' | 'test';
    scannerId: string;
    purposes: readonly HandlePurpose[];
    now: number;
  },
): Promise<UsedHandle | null> {
  const marks = h.purposes.map(() => '?').join(', ');
  const params: SqlValue[] = [
    h.now,
    h.tokenHash,
    h.orgId,
    h.mode,
    h.scannerId,
    h.now,
    ...h.purposes,
  ];
  const row = await first<{
    pass_id: string;
    purpose: HandlePurpose;
    help_request_id: string | null;
  }>(
    db,
    `UPDATE scan_kiosk_handles SET used_at = ?
     WHERE token_hash = ? AND org_id = ? AND mode = ? AND scanner_id = ?
       AND used_at IS NULL AND expires_at > ? AND purpose IN (${marks})
     RETURNING pass_id, purpose, help_request_id`,
    params,
  );
  return row
    ? { passId: row.pass_id, purpose: row.purpose, helpRequestId: row.help_request_id }
    : null;
}
