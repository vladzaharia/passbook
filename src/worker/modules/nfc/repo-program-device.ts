import type { ScanDeviceCapabilities } from '../../../shared/contracts/scanning-sessions.ts';
import { readStoredCapabilities } from '../../../shared/stored-capabilities.ts';
import { first } from '../../platform/db.ts';

/** The last report a device sent (`POST /scan/device`), or null when it never reported or the row is unreadable. */
export async function reportedCapabilities(
  db: D1Database,
  orgId: string,
  scannerId: string,
): Promise<ScanDeviceCapabilities | null> {
  const row = await first<{ capabilities: string | null }>(
    db,
    'SELECT capabilities FROM scanning_devices WHERE scanner_id = ? AND org_id = ?',
    [scannerId, orgId],
  );
  return readStoredCapabilities(row?.capabilities ?? null);
}

/**
 * The device an admin last reported from: its managed scanner row and report. The latest report decides, so an
 * admin who has since opened the console in a browser is not relaying from the app.
 */
export async function adminReportedDevice(
  db: D1Database,
  orgId: string,
  mode: string,
  userId: string,
): Promise<{
  scannerId: string;
  credentialEpoch: number;
  capabilities: ScanDeviceCapabilities | null;
} | null> {
  const row = await first<{ id: string; credential_epoch: number; capabilities: string | null }>(
    db,
    `SELECT s.id, s.credential_epoch, d.capabilities
       FROM scanning_devices d
       JOIN scanners s ON s.id = d.scanner_id AND s.org_id = d.org_id
      WHERE d.admin_user_id = ? AND d.org_id = ? AND d.mode = ? AND s.revoked_at IS NULL AND s.device_role = 'scan'
      ORDER BY d.reported_at DESC LIMIT 1`,
    [userId, orgId, mode],
  );
  return row
    ? {
        scannerId: row.id,
        credentialEpoch: row.credential_epoch,
        capabilities: readStoredCapabilities(row.capabilities),
      }
    : null;
}
