import { all, run, stmt } from '../../platform/db.ts';

export interface KioskStatusWrite {
  screen: string;
  batteryPct: number | null;
  charging: boolean | null;
  camera: string;
  /** The reader's status JSON with `reportedAt` stamped by the server, or null. */
  nfcReader: string | null;
  ipPrefix: string | null;
  at: number;
}

/** What the kiosk reports now: one row per kiosk, replaced on every heartbeat. */
export const upsertKioskStatus = (
  db: D1Database,
  scanner: { id: string; orgId: string; mode: string },
  w: KioskStatusWrite,
) =>
  run(
    db,
    `INSERT INTO scan_kiosk_status (scanner_id, org_id, mode, screen, battery_pct, charging, camera, nfc_reader, ip_prefix, at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (scanner_id) DO UPDATE SET screen = excluded.screen, battery_pct = excluded.battery_pct,
       charging = excluded.charging, camera = excluded.camera, nfc_reader = excluded.nfc_reader,
       ip_prefix = excluded.ip_prefix, at = excluded.at`,
    [
      scanner.id,
      scanner.orgId,
      scanner.mode,
      w.screen,
      w.batteryPct,
      w.charging === null ? null : w.charging ? 1 : 0,
      w.camera,
      w.nfcReader,
      w.ipPrefix,
      w.at,
    ],
  );

/** Every window of one kiosk's PIN-miss counters (the org-wide kiosk counter is not here). */
export const clearKioskPinCountersStmt = (db: D1Database, hourKey: string, dayKey: string) =>
  stmt(db, 'DELETE FROM counters WHERE key IN (?, ?)', [hourKey, dayKey]);

/** The counts of the given (key, window) pairs. */
export const kioskPinCounters = (db: D1Database, pairs: [string, number][]) =>
  all<{ key: string; count: number }>(
    db,
    `SELECT key, count FROM counters WHERE ${pairs.map(() => '(key = ? AND window_start = ?)').join(' OR ')}`,
    pairs.flat(),
  );
