import { all, first } from '../../platform/db.ts';

/** Whether an acceptance row exists and whether it already holds a signature: a second put would orphan the first. */
export async function signatureRowState(
  db: D1Database,
  orgId: string,
  acceptanceId: string,
): Promise<'none' | 'open' | 'held'> {
  const row = await first<{ held: number }>(
    db,
    'SELECT signature_object IS NOT NULL AS held FROM scan_agreement_acceptances WHERE id = ? AND org_id = ?',
    [acceptanceId, orgId],
  );
  return row === null ? 'none' : row.held ? 'held' : 'open';
}

/** Sets the signature columns of a row that holds none; resolves to whether this call won. */
export async function claimSignatureRow(
  db: D1Database,
  orgId: string,
  acceptanceId: string,
  c: {
    signatureKey: string;
    object: string;
    kekVersion: number;
    wrappedDek: Uint8Array;
    iv: Uint8Array;
  },
): Promise<boolean> {
  const rows = await all<{ id: string }>(
    db,
    `UPDATE scan_agreement_acceptances
        SET signature_key = ?, signature_object = ?, kek_version = ?, wrapped_dek = ?, iv = ?
      WHERE id = ? AND org_id = ? AND signature_object IS NULL AND signature_deleted_at IS NULL RETURNING id`,
    [c.signatureKey, c.object, c.kekVersion, c.wrappedDek, c.iv, acceptanceId, orgId],
  );
  return rows.length > 0;
}
