import type { Mode } from '../../../shared/contracts/common.ts';
import { all, run } from '../../platform/db.ts';

export type KioskStatusEvent = 'offline' | 'online' | 'lookup_locked' | 'network_refused';
export type StatusMark = 'offline_at' | 'network_refused_at' | 'locked_at';

export interface KioskRef {
  scannerId: string;
  orgId: string;
  mode: Mode;
}

/**
 * The feed row of `scanners_status_feed` (0350) for the four statuses the trigger does not cover: the
 * same kill switch, active org, no developer Live, and the session of the device. Nothing without a session.
 */
export const insertStatusEvent = (
  db: D1Database,
  k: KioskRef,
  status: KioskStatusEvent,
  at: number,
) =>
  run(
    db,
    `INSERT OR IGNORE INTO event_feed (event_id, org_id, mode, scanner_id, type, kind, actor_type, data, at)
     SELECT 'hev-scanner-' || lower(hex(randomblob(12))), ?, ?, ?, 'scanner.status_changed', 'scanner.status_changed', NULL,
       json_object('scannerId', ?, 'sessionId', d.session_id, 'deviceRole', 'kiosk', 'status', ?), ?
     FROM scanning_devices d JOIN orgs o ON o.id = ? AND o.status = 'active'${k.mode === 'live' ? " AND o.kind <> 'developer'" : ''}
     WHERE d.scanner_id = ? AND d.org_id = ?
       AND NOT EXISTS (SELECT 1 FROM settings WHERE scope = 'platform' AND key = 'events.feed' AND value = '"off"')
     ORDER BY d.session_id LIMIT 1`,
    [k.orgId, k.mode, k.scannerId, k.scannerId, status, at, k.orgId, k.scannerId, k.orgId],
  );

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
     RETURNING scanner_id`,
    [at, scope.orgId, scope.mode, ...(scope.scannerId ? [scope.scannerId] : []), since],
  );

/** Marks every kiosk whose last heartbeat is older than `cutoff` and not revoked; the ones that went offline. */
export const claimOffline = (db: D1Database, at: number, cutoff: number) =>
  all<{ scanner_id: string; org_id: string; mode: Mode }>(
    db,
    `UPDATE scan_kiosk_status SET offline_at = ?
     WHERE at < ? AND offline_at IS NULL
       AND scanner_id IN (SELECT id FROM scanners WHERE device_role = 'kiosk' AND revoked_at IS NULL)
     RETURNING scanner_id, org_id, mode`,
    [at, cutoff],
  );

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
