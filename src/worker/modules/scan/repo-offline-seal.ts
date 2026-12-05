import type { Envelope } from '../../platform/crypto.ts';
import { first } from '../../platform/db.ts';

export type KeyScanner = { id: string; orgId: string; mode: string };

export interface SealKeyRow {
  kid: string;
  spki: string;
  kek_version: number;
  iv: unknown;
  wrapped_dek: unknown;
  ciphertext: unknown;
}

export const getSealKey = (db: D1Database, scannerId: string) =>
  first<SealKeyRow>(
    db,
    'SELECT kid, spki, kek_version, iv, wrapped_dek, ciphertext FROM scan_offline_seal_keys WHERE scanner_id = ?1',
    [scannerId],
  );

export const sealKeyStmt = (db: D1Database, scannerId: string) =>
  db.prepare('SELECT kid, spki FROM scan_offline_seal_keys WHERE scanner_id = ?1').bind(scannerId);

/** Inserts only for a live (unrevoked) scanner of the named org and mode; a lost race leaves no row. Returns the new key, or null when nothing was inserted. */
export async function insertSealKey(
  db: D1Database,
  scanner: KeyScanner,
  key: { kid: string; spki: string; envelope: Envelope; now: number },
): Promise<{ kid: string; spki: string } | null> {
  const { envelope } = key;
  return first<{ kid: string; spki: string }>(
    db,
    `INSERT OR IGNORE INTO scan_offline_seal_keys
       (scanner_id, org_id, mode, kid, kek_version, iv, wrapped_dek, ciphertext, spki, created_at)
     SELECT id, org_id, mode, ?2, ?3, ?4, ?5, ?6, ?7, ?8 FROM scanners
     WHERE id = ?1 AND org_id = ?9 AND mode = ?10 AND revoked_at IS NULL
     RETURNING kid, spki`,
    [
      scanner.id,
      key.kid,
      envelope.kekVersion,
      envelope.iv,
      envelope.wrappedDek,
      envelope.ciphertext,
      key.spki,
      key.now,
      scanner.orgId,
      scanner.mode,
    ],
  );
}
