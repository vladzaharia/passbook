import { all, first, run, type SqlValue, stmt } from '../../platform/db.ts';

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

/** The one `admit` handle of a help request: written only when none exists, used or not, so a poll never mints a second. */
export async function insertAdmitOnce(db: D1Database, h: HandleRow): Promise<boolean> {
  const done = await run(
    db,
    `INSERT INTO scan_kiosk_handles
       (token_hash, org_id, mode, scanner_id, pass_id, purpose, help_request_id, created_at, expires_at)
     SELECT ?, ?, ?, ?, ?, 'admit', ?, ?, ?
     WHERE NOT EXISTS (SELECT 1 FROM scan_kiosk_handles WHERE help_request_id = ? AND purpose = 'admit')`,
    [
      h.tokenHash,
      h.orgId,
      h.mode,
      h.scannerId,
      h.passId,
      h.helpRequestId,
      h.createdAt,
      h.expiresAt,
      h.helpRequestId,
    ],
  );
  return done.changes > 0;
}

/** A presence cancel (K-D18): the device's open `kiosk_admit` requests and approved grants end, with no cooldown. */
export async function cancelOpenAdmits(
  db: D1Database,
  at: { orgId: string; mode: 'live' | 'test'; scannerId: string },
  except: string | null,
): Promise<{ id: string; sessionId: string }[]> {
  const rows = await all<{ id: string; session_id: string }>(
    db,
    `UPDATE scan_help_requests SET state = 'cancelled', resolved_by = 'requester', version = version + 1
     WHERE org_id = ? AND mode = ? AND requester_scanner_id = ? AND topic = 'kiosk_admit'
       AND state IN ('open', 'claimed', 'approved') AND id IS NOT ?
     RETURNING id, session_id`,
    [at.orgId, at.mode, at.scannerId, except],
  );
  return rows.map((r) => ({ id: r.id, sessionId: r.session_id }));
}
