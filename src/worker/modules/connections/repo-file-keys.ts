import { first, run } from '../../platform/db.ts';

/** The sealed data key of one uploaded file; the envelope columns are what keys.rewrap and keys.reseal move. */
export interface FileKeyRow {
  kek_version: number;
  iv: ArrayBuffer;
  wrapped_dek: ArrayBuffer;
  ciphertext: ArrayBuffer;
}

export const getFileKey = (db: D1Database, fileId: string, orgId: string) =>
  first<FileKeyRow>(
    db,
    'SELECT kek_version, iv, wrapped_dek, ciphertext FROM connection_file_keys WHERE file_id = ? AND org_id = ?',
    [fileId, orgId],
  );

/** First writer wins: a second concurrent upload of a part keeps the key the first one used. */
export async function insertFileKey(
  db: D1Database,
  r: {
    fileId: string;
    orgId: string;
    kekVersion: number;
    iv: Uint8Array;
    wrappedDek: Uint8Array;
    ciphertext: Uint8Array;
    now: number;
  },
): Promise<void> {
  await run(
    db,
    `INSERT OR IGNORE INTO connection_file_keys
       (file_id, org_id, kek_version, iv, wrapped_dek, ciphertext, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [r.fileId, r.orgId, r.kekVersion, r.iv, r.wrappedDek, r.ciphertext, r.now],
  );
}

export async function deleteFileKey(db: D1Database, fileId: string, orgId: string): Promise<void> {
  await run(db, 'DELETE FROM connection_file_keys WHERE file_id = ? AND org_id = ?', [
    fileId,
    orgId,
  ]);
}
