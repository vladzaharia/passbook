import { all, run } from '../../platform/db.ts';
import { type SealedPushToken, sealedColumns } from '../apple/push-token-seal.ts';

export interface LegacyDevicePassRow {
  rowid: number;
  devicePassId: string;
  deviceId: string;
  pushToken: string;
}

/** Rows still holding a plain token: no envelope yet. Oldest first, bounded by `limit`. */
export async function legacyDevicePassRows(
  db: D1Database,
  limit: number,
): Promise<LegacyDevicePassRow[]> {
  const rows = await all<{
    rowid: number;
    device_pass_id: string;
    device_id: string;
    push_token: string;
  }>(
    db,
    `SELECT rowid, device_pass_id, device_id, push_token FROM device_pass_devices
     WHERE kek_version IS NULL ORDER BY rowid LIMIT ?`,
    [limit],
  );
  return rows.map((r) => ({
    rowid: r.rowid,
    devicePassId: r.device_pass_id,
    deviceId: r.device_id,
    pushToken: r.push_token,
  }));
}

/** Seals one legacy row, fenced on the plain value it was read with; false when the row moved on. */
export async function sealLegacyDevicePassRow(
  db: D1Database,
  row: LegacyDevicePassRow,
  sealed: SealedPushToken,
): Promise<boolean> {
  const result = await run(
    db,
    `UPDATE device_pass_devices SET push_token = ?, kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
     WHERE rowid = ? AND kek_version IS NULL AND push_token = ?`,
    [...sealedColumns(sealed), row.rowid, row.pushToken],
  );
  return result.changes > 0;
}
