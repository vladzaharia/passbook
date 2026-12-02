import type { Mode } from '../../../shared/contracts/common.ts';
import { all, first } from '../../platform/db.ts';

export interface KioskStatusRow {
  screen: string;
  battery_pct: number | null;
  charging: number | null;
  camera: string;
  nfc_reader: string | null;
  at: number;
}

/** What the kiosk last reported; null until its first heartbeat. */
export const kioskStatusRow = (db: D1Database, orgId: string, mode: Mode, scannerId: string) =>
  first<KioskStatusRow>(
    db,
    `SELECT screen, battery_pct, charging, camera, nfc_reader, at FROM scan_kiosk_status
     WHERE scanner_id = ? AND org_id = ? AND mode = ?`,
    [scannerId, orgId, mode],
  );

/** Scans since `since`, by the path that made them (`scans.via`, set by the kiosk's act only). */
export const kioskPathCounts = (
  db: D1Database,
  orgId: string,
  mode: Mode,
  scannerId: string,
  since: number,
) =>
  all<{ via: string; n: number }>(
    db,
    `SELECT via, COUNT(*) AS n FROM scans
     WHERE org_id = ? AND mode = ? AND scanner_id = ? AND via IS NOT NULL AND at >= ?
     GROUP BY via`,
    [orgId, mode, scannerId, since],
  );

/** Help the kiosk raised since `since`, with the seconds each took to be claimed (null: nobody did). */
export const kioskHelpRows = (
  db: D1Database,
  orgId: string,
  mode: Mode,
  scannerId: string,
  since: number,
) =>
  all<{ raised_at: number; claimed_at: number | null }>(
    db,
    `SELECT raised_at, claimed_at FROM scan_help_requests
     WHERE org_id = ? AND mode = ? AND requester_scanner_id = ? AND topic IN ('kiosk_help', 'kiosk_admit')
       AND raised_at >= ? ORDER BY raised_at DESC LIMIT 500`,
    [orgId, mode, scannerId, since],
  );

/** The device's miss counts per 10-minute window since `since` (`counters`, written by the stop grants). */
export const kioskMissWindows = (
  db: D1Database,
  orgId: string,
  mode: Mode,
  scannerId: string,
  since: number,
) =>
  all<{ window_start: number; count: number }>(
    db,
    'SELECT window_start, count FROM counters WHERE key = ? AND window_start >= ?',
    [`scan:miss:${JSON.stringify([orgId, mode, `s:${scannerId}`])}`, since],
  );
