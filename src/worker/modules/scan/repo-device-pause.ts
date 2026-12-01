import type { Mode } from '../../../shared/contracts/common.ts';
import { type PausedByRole, PausedByRoleSchema } from '../../../shared/contracts/scan-session.ts';
import { first } from '../../platform/db.ts';

/** When the kiosk was paused from reach, or null while it runs. */
export async function pausedAtOf(
  db: D1Database,
  orgId: string,
  mode: Mode,
  scannerId: string,
): Promise<number | null> {
  const row = await first<{ paused_at: number | null }>(
    db,
    'SELECT paused_at FROM scanners WHERE id = ? AND org_id = ? AND mode = ?',
    [scannerId, orgId, mode],
  );
  return row?.paused_at ?? null;
}

/** The role that paused the device (`manager`, `desk`, `door` or `admin`), or null when it runs or the value is not a role. */
export async function pausedByOf(
  db: D1Database,
  orgId: string,
  mode: Mode,
  scannerId: string,
): Promise<PausedByRole | null> {
  const row = await first<{ paused_by: string | null; paused_at: number | null }>(
    db,
    'SELECT paused_by, paused_at FROM scanners WHERE id = ? AND org_id = ? AND mode = ?',
    [scannerId, orgId, mode],
  );
  const role = PausedByRoleSchema.safeParse(row?.paused_at ? row.paused_by : null);
  return role.success ? role.data : null;
}
