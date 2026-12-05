import type { Mode } from '../../../shared/contracts/common.ts';
import { all } from '../../platform/db.ts';

export type StatusMark = 'offline_at' | 'network_refused_at' | 'locked_at';

export interface KioskRef {
  scannerId: string;
  orgId: string;
  mode: Mode;
}

/** Sets a mark when it is unset or older than `since`; the kiosks that took it (the ones to announce). */
export const claimMark = (
  db: D1Database,
  mark: StatusMark,
  scope: { orgId: string; mode: Mode; scannerId?: string },
  at: number,
  since: number,
) =>
  all<{ scanner_id: string }>(
    db,
    `UPDATE scan_kiosk_status SET ${mark} = ?
     WHERE org_id = ? AND mode = ?${scope.scannerId ? ' AND scanner_id = ?' : ''} AND (${mark} IS NULL OR ${mark} < ?)
       AND EXISTS (SELECT 1 FROM scanning_devices d WHERE d.scanner_id = scan_kiosk_status.scanner_id)
       AND EXISTS (SELECT 1 FROM scanners s WHERE s.id = scan_kiosk_status.scanner_id AND s.revoked_at IS NULL${mark === 'locked_at' ? " AND s.device_role = 'kiosk'" : ''})
     RETURNING scanner_id`,
    [at, scope.orgId, scope.mode, ...(scope.scannerId ? [scope.scannerId] : []), since],
  );

export const OFFLINE_BATCH = 500;

/** Marks up to `OFFLINE_BATCH` kiosks and screens whose last heartbeat is older than `cutoff` and not revoked; how many went offline. */
export async function claimOffline(db: D1Database, at: number, cutoff: number): Promise<number> {
  const rows = await all<{ scanner_id: string }>(
    db,
    `UPDATE scan_kiosk_status SET offline_at = ?
     WHERE rowid IN (
       SELECT rowid FROM scan_kiosk_status
       WHERE at < ? AND offline_at IS NULL
         AND scanner_id IN (SELECT id FROM scanners WHERE device_role IN ('kiosk', 'customer', 'monitor') AND revoked_at IS NULL)
       LIMIT ${OFFLINE_BATCH})
     RETURNING scanner_id`,
    [at, cutoff],
  );
  return rows.length;
}

/** A heartbeat from an offline kiosk: clears the mark and takes the beat in one statement; true when it was offline. */
export async function claimOnline(db: D1Database, scannerId: string, at: number): Promise<boolean> {
  const rows = await all<{ scanner_id: string }>(
    db,
    `UPDATE scan_kiosk_status SET offline_at = NULL, at = ?
     WHERE scanner_id = ? AND offline_at IS NOT NULL RETURNING scanner_id`,
    [at, scannerId],
  );
  return rows.length > 0;
}
