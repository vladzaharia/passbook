import { all } from '../../platform/db.ts';
import type { ScanActor } from './actor.ts';

/** The reason a read is recorded under when the kiosk was paused at the time it was made. */
export const KIOSK_PAUSED = 'KIOSK_PAUSED';

/**
 * The kiosk's pause windows that reach back to `oldestTs`, as a test on a read's date. A read dated from the
 * moment of a pause up to its resume (an open pause has no end) was made while the kiosk was held; it is
 * recorded and never acted on, however late it syncs.
 */
export async function loadPauseWindow(
  db: D1Database,
  actor: ScanActor,
  oldestTs: number,
): Promise<(clientTs: number) => boolean> {
  if (!actor.scanner) return () => false;
  const rows = await all<{ paused_at: number; resumed_at: number | null }>(
    db,
    `SELECT paused_at, resumed_at FROM scan_kiosk_pauses
      WHERE scanner_id = ? AND org_id = ? AND mode = ? AND (resumed_at IS NULL OR resumed_at >= ?)`,
    [actor.scanner.id, actor.orgId, actor.mode, oldestTs],
  );
  return (ts) =>
    rows.some((r) => ts >= r.paused_at && (r.resumed_at === null || ts < r.resumed_at));
}
