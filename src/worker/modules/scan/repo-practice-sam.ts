import { first, run } from '../../platform/db.ts';

export interface PracticeManagerRow {
  id: string;
  auth_epoch: number;
}

/** The org's practice manager row, if one was made. Only the practice paths ever read it by this flag. */
export const practiceManagerRow = (db: D1Database, orgId: string) =>
  first<PracticeManagerRow>(
    db,
    'SELECT id, auth_epoch FROM scan_staff WHERE org_id=? AND practice=1 AND disabled_at IS NULL',
    [orgId],
  );

/** One row per org (unique index); a concurrent first make or a taken name (the name trigger aborts) is a no-op. */
export async function insertPracticeManager(
  db: D1Database,
  row: {
    id: string;
    orgId: string;
    name: string;
    pinHash: string;
    pinMacVersion: number | null;
    now: number;
  },
): Promise<boolean> {
  const { changes } = await run(
    db,
    `INSERT INTO scan_staff (id, org_id, name, role, pin_hash, pin_mac_version, pin_set_at, practice, created_at, updated_at)
     SELECT ?, ?, ?, 'manager', ?, ?, ?, 1, ?, ?
     WHERE NOT EXISTS (SELECT 1 FROM scan_staff WHERE org_id=? AND name=? COLLATE NOCASE AND disabled_at IS NULL)
     ON CONFLICT DO NOTHING`,
    [
      row.id,
      row.orgId,
      row.name,
      row.pinHash,
      row.pinMacVersion,
      row.now,
      row.now,
      row.now,
      row.orgId,
      row.name,
    ],
  );
  return changes === 1;
}

/** Whether a pass is a current practice pass of the kit made for this Live session. */
export async function isPracticePass(
  db: D1Database,
  orgId: string,
  liveSessionId: string,
  passId: string,
): Promise<boolean> {
  const row = await first<{ n: number }>(
    db,
    `SELECT COUNT(*) AS n FROM scan_practice_passes
     WHERE pass_id=? AND org_id=? AND live_session_id=? AND voided_at IS NULL AND archived_at IS NULL`,
    [passId, orgId, liveSessionId],
  );
  return (row?.n ?? 0) === 1;
}

/** A session's Require practice setting; null when the session is not in the org. */
export const requirePracticeOf = (db: D1Database, orgId: string, sessionId: string) =>
  first<{ require_practice: 'off' | 'offer' | 'required' }>(
    db,
    'SELECT require_practice FROM scanning_sessions WHERE id=? AND org_id=?',
    [sessionId, orgId],
  );

/** The session a Staff device is placed in and its layout surface. */
export const devicePlacement = (db: D1Database, orgId: string, scannerId: string, mode: string) =>
  first<{ session_id: string; surface: string }>(
    db,
    'SELECT session_id, surface FROM scanning_devices WHERE scanner_id = ? AND org_id = ? AND mode = ?',
    [scannerId, orgId, mode],
  );
