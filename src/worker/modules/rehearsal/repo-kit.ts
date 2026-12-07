import { first } from '../../platform/db.ts';

/** Who made a Test scanning session of this org; null when it is gone or no signed-in person made it. */
export async function sessionCreator(
  db: D1Database,
  orgId: string,
  id: string,
): Promise<{ createdBy: string | null; createdAt: number } | null> {
  const row = await first<{ created_by: string | null; created_at: number }>(
    db,
    `SELECT created_by, created_at FROM scanning_sessions
      WHERE id = ? AND org_id = ? AND mode = 'test' AND deleted_at IS NULL`,
    [id, orgId],
  );
  return row ? { createdBy: row.created_by, createdAt: row.created_at } : null;
}

/** Who added a staff row of this org. */
export async function staffCreator(
  db: D1Database,
  orgId: string,
  id: string,
): Promise<{ createdBy: string | null; createdAt: number } | null> {
  const row = await first<{ created_by: string | null; created_at: number }>(
    db,
    'SELECT created_by, created_at FROM scan_staff WHERE id = ? AND org_id = ? AND disabled_at IS NULL',
    [id, orgId],
  );
  return row ? { createdBy: row.created_by, createdAt: row.created_at } : null;
}

/** The admin whose own Test scanner this is ("Scan as Admin"). */
export async function adminDeviceOwner(
  db: D1Database,
  orgId: string,
  id: string,
): Promise<{ userId: string | null; createdAt: number } | null> {
  const row = await first<{ admin_user_id: string | null; created_at: number }>(
    db,
    `SELECT st.admin_user_id, s.created_at FROM scanner_setups st JOIN scanners s ON s.id = st.scanner_id
      WHERE st.scanner_id = ? AND st.org_id = ? AND st.mode = 'test' AND st.revoked_at IS NULL`,
    [id, orgId],
  );
  return row ? { userId: row.admin_user_id, createdAt: row.created_at } : null;
}

/** Whether a staff row is in Live use: a Live scanner is signed in as them, or a Live scan names them. */
export async function staffInLive(db: D1Database, orgId: string, id: string): Promise<boolean> {
  const row = await first<{ found: number }>(
    db,
    `SELECT 1 AS found WHERE EXISTS (SELECT 1 FROM scanners WHERE org_id = ? AND mode = 'live' AND staff_id = ?)
        OR EXISTS (SELECT 1 FROM scans WHERE org_id = ? AND mode = 'live' AND staff_id = ?)`,
    [orgId, id, orgId, id],
  );
  return row !== null;
}
