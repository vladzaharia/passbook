import { writePart } from '../../platform/authority-include.ts';
import { all, run } from '../../platform/db.ts';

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

/** The counts of the given (key, window) pairs. */
export const kioskPinCounters = (db: D1Database, pairs: [string, number][]) =>
  all<{ key: string; count: number }>(
    db,
    `SELECT key, count FROM counters WHERE ${pairs.map(() => '(key = ? AND window_start = ?)').join(' OR ')}`,
    pairs.flat(),
  );

/** Parts of the clear grant: the kiosk's own counters and markers, in every window. */
export const clearKioskKeysPart = (keys: string[]) =>
  writePart(
    `DELETE FROM counters WHERE key IN (${keys.map(() => '?').join(', ')}) AND {grant}`,
    keys,
  );

/** Parts of the clear grant: the org-wide kiosk counter, only while it is still spent, and its marker. */
export const clearOrgKioskParts = (
  counter: { key: string; window: number; cap: number },
  markerKey: string,
) => [
  writePart('DELETE FROM counters WHERE key = ? AND window_start = ? AND count >= ? AND {grant}', [
    counter.key,
    counter.window,
    counter.cap,
  ]),
  // Only once the counter row is gone: a refund that left it in place keeps its marker.
  writePart(
    'DELETE FROM counters WHERE key = ? AND NOT EXISTS (SELECT 1 FROM counters WHERE key = ? AND window_start = ?) AND {grant}',
    [markerKey, counter.key, counter.window],
  ),
];
