import type { ScanDeviceCapabilities } from '../../../shared/contracts/scanning-sessions.ts';
import { readStoredCapabilities } from '../../../shared/stored-capabilities.ts';
import { first } from '../../platform/db.ts';

/** A report older than this no longer says what the device is. */
export const REPORT_FRESH_MS = 15 * 60_000;

/**
 * The last report a device sent (`POST /scan/device`) in this mode and within `REPORT_FRESH_MS` of `now`, or
 * null when it never reported, the report is stale or the row is unreadable.
 */
export async function reportedCapabilities(
  db: D1Database,
  orgId: string,
  scannerId: string,
  mode: string,
  now: number,
): Promise<ScanDeviceCapabilities | null> {
  const row = await first<{ capabilities: string | null }>(
    db,
    `SELECT capabilities FROM scanning_devices
      WHERE scanner_id = ? AND org_id = ? AND mode = ? AND reported_at > ?`,
    [scannerId, orgId, mode, now - REPORT_FRESH_MS],
  );
  return readStoredCapabilities(row?.capabilities ?? null);
}
