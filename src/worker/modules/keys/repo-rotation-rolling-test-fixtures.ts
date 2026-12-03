import { credentialAad, encryptSecret, type KekRing } from '../../platform/crypto.ts';
import { run } from '../../platform/db.ts';

const KIND = 'pass-rolling-seed.v1';
const TEXT = 'rolling-vector';

/** A sealed rolling seed on `passId`, for the rotation and reseal places. */
export async function seedRolling(
  db: D1Database,
  ring: KekRing,
  passId: string,
  org: string,
  now: number,
) {
  const e = await encryptSecret(ring, TEXT, credentialAad(passId, org, KIND));
  await run(
    db,
    `INSERT INTO pass_rolling (pass_id, org_id, mode, kek_version, iv, wrapped_dek, ciphertext, key_version, handle_ref, interval_s, created_at)
     SELECT id, org_id, mode, ?, ?, ?, ?, 1, ?, 600, ? FROM passes WHERE id = ?`,
    [e.kekVersion, e.iv, e.wrappedDek, e.ciphertext, `h1:rotation:${passId}`, now, passId],
  );
  return { table: 'pass_rolling', id: passId, org, kind: KIND, text: TEXT };
}
