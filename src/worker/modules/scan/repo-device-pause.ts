import type { Mode } from '../../../shared/contracts/common.ts';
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
