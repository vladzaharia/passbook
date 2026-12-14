import { first } from '../../platform/db.ts';

export interface PracticeManagerRow {
  id: string;
  auth_epoch: number;
}

/** The org's practice manager row, if one was made. Only the practice paths ever read it by this flag. */
export const practiceManagerRow = (db: D1Database, orgId: string) =>
  first<PracticeManagerRow>(
    db,
    'SELECT id, auth_epoch FROM scan_staff WHERE org_id=? AND practice=1 AND created_by IS NULL AND disabled_at IS NULL',
    [orgId],
  );

/** Whether the row is the org's practice manager, disabled or not. */
export async function isPracticeStaff(db: D1Database, orgId: string, id: string) {
  const row = await first<{ n: number }>(
    db,
    'SELECT COUNT(*) AS n FROM scan_staff WHERE id=? AND org_id=? AND practice=1',
    [id, orgId],
  );
  return (row?.n ?? 0) > 0;
}

/** Whether an active staff member already holds the name (the name trigger compares NOCASE). */
export async function staffNameTaken(db: D1Database, orgId: string, name: string) {
  const row = await first<{ n: number }>(
    db,
    'SELECT COUNT(*) AS n FROM scan_staff WHERE org_id=? AND name=? COLLATE NOCASE AND disabled_at IS NULL',
    [orgId, name],
  );
  return (row?.n ?? 0) > 0;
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
