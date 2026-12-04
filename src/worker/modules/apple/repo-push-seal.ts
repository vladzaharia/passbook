import { all, run } from '../../platform/db.ts';
import { type SealedPushToken, sealedColumns } from './push-token-seal.ts';
import {
  type AppleCredential,
  appleCredentialParams,
  appleCredentialSql,
} from './repo-credential.ts';

export async function updatePushToken(
  db: D1Database,
  r: { deviceId: string; pass: AppleCredential; pushToken: SealedPushToken },
): Promise<boolean> {
  const { pass } = r;
  const result = await run(
    db,
    `UPDATE registrations SET push_token = ?, kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
     WHERE device_id = ? AND identity_id = ? AND pass_id = ? AND credential_generation = ?
       AND EXISTS (SELECT 1 FROM passes p WHERE ${appleCredentialSql})`,
    [
      ...sealedColumns(r.pushToken),
      r.deviceId,
      pass.identityId,
      pass.id,
      pass.credentialGeneration,
      ...appleCredentialParams(pass),
    ],
  );
  return result.changes > 0;
}

export interface LegacyTokenRow {
  rowid: number;
  deviceId: string;
  identityId: string;
  /** Empty for a devices row. */
  passId: string;
  pushToken: string;
}

export type LegacyTokenTable = 'devices' | 'registrations';

/** Rows still holding a plain token: no envelope yet. Oldest first, bounded by `limit`. */
export async function legacyTokenRows(
  db: D1Database,
  table: LegacyTokenTable,
  limit: number,
): Promise<LegacyTokenRow[]> {
  const pass = table === 'registrations' ? 'pass_id' : "''";
  const rows = await all<{
    rowid: number;
    device_id: string;
    identity_id: string;
    pass_id: string;
    push_token: string;
  }>(
    db,
    `SELECT rowid, device_id, identity_id, ${pass} AS pass_id, push_token FROM ${table}
     WHERE kek_version IS NULL ORDER BY rowid LIMIT ?`,
    [limit],
  );
  return rows.map((r) => ({
    rowid: r.rowid,
    deviceId: r.device_id,
    identityId: r.identity_id,
    passId: r.pass_id,
    pushToken: r.push_token,
  }));
}

/** Seals one legacy row, fenced on the plain value it was read with; false when the row moved on. */
export async function sealLegacyRow(
  db: D1Database,
  table: LegacyTokenTable,
  row: LegacyTokenRow,
  sealed: SealedPushToken,
): Promise<boolean> {
  const sql =
    table === 'devices'
      ? `UPDATE devices SET push_token = ?, kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
         WHERE rowid = ? AND kek_version IS NULL AND push_token = ?`
      : `UPDATE registrations SET push_token = ?, kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
         WHERE rowid = ? AND kek_version IS NULL AND push_token = ?`;
  const result = await run(db, sql, [...sealedColumns(sealed), row.rowid, row.pushToken]);
  return result.changes > 0;
}
