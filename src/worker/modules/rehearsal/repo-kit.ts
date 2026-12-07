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
    'SELECT created_by, created_at FROM scan_staff WHERE id = ? AND org_id = ?',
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
      WHERE st.scanner_id = ? AND st.org_id = ? AND st.mode = 'test'`,
    [id, orgId],
  );
  return row ? { userId: row.admin_user_id, createdAt: row.created_at } : null;
}
