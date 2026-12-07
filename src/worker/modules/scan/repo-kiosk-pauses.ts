import { all } from '../../platform/db.ts';

export type KioskPauseRow = { paused_at: number; resumed_at: number | null };

/** A kiosk's pause windows still open at `since` or closed after it. */
export const listKioskPauses = (
  db: D1Database,
  q: { scannerId: string; orgId: string; mode: string; since: number },
) =>
  all<KioskPauseRow>(
    db,
    `SELECT paused_at, resumed_at FROM scan_kiosk_pauses
      WHERE scanner_id = ? AND org_id = ? AND mode = ? AND (resumed_at IS NULL OR resumed_at >= ?)`,
    [q.scannerId, q.orgId, q.mode, q.since],
  );
