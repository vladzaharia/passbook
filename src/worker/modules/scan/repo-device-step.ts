import { BADGE_LIMITS } from '../../../shared/contracts/scan-badges.ts';
import { run } from '../../platform/db.ts';
import type { ScannerRow } from './repo-device.ts';

/**
 * A user action moves the step-up's idle clock (at most once a minute); a poll never calls this. Only
 * the binding that was read, and only while the step-up still stands.
 */
export async function touchStepUp(
  db: D1Database,
  scanner: ScannerRow,
  now: number,
  everyMs: number,
): Promise<void> {
  await run(
    db,
    `UPDATE scanners SET staff_step_seen_at = ?
     WHERE id = ? AND staff_id IS ? AND staff_since IS ? AND staff_step_level IS NOT NULL
       AND staff_step_seen_at <= ? AND staff_step_seen_at > ?`,
    [
      now,
      scanner.id,
      scanner.staffId,
      scanner.staffSince,
      now - everyMs,
      now - BADGE_LIMITS.stepUpIdleMs,
    ],
  );
}

/** Drops a lapsed step-up (idle past 15 minutes); the binding itself stays. */
export async function clearStepUp(db: D1Database, scanner: ScannerRow, now: number): Promise<void> {
  await run(
    db,
    `UPDATE scanners SET staff_step_level = NULL, staff_step_seen_at = NULL
     WHERE id = ? AND staff_id IS ? AND staff_since IS ? AND staff_step_level IS NOT NULL
       AND staff_step_seen_at <= ?`,
    [scanner.id, scanner.staffId, scanner.staffSince, now - BADGE_LIMITS.stepUpIdleMs],
  );
  scanner.staffStepLevel = null;
  scanner.staffStepSeenAt = null;
}
