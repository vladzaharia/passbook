import type { Mode } from '../../../shared/contracts/common.ts';
import type { Envelope } from '../../platform/crypto.ts';
import { first } from '../../platform/db.ts';
import { type EnvelopeRaw, envelopeOf } from './keyset-seal.ts';

export interface RekeyTarget {
  tagId: string;
  keysetId: string;
  /** The key version the tag's keys were last written under (the admin row's), and how many rekeys since it was made. */
  adminVersion: number;
  gen: number;
  /** K2, sealed. */
  sun: Envelope;
  /** K0, K3 and K4, sealed. */
  admin: Envelope;
}

interface Raw {
  tag_id: string;
  keyset_id: string;
  admin_version: number;
  rekey_gen: number;
  s_kek_version: number;
  s_iv: EnvelopeRaw['iv'];
  s_wrapped_dek: EnvelopeRaw['wrapped_dek'];
  s_ciphertext: EnvelopeRaw['ciphertext'];
  a_kek_version: number;
  a_iv: EnvelopeRaw['iv'];
  a_wrapped_dek: EnvelopeRaw['wrapped_dek'];
  a_ciphertext: EnvelopeRaw['ciphertext'];
}

/**
 * The tag of this tenant with this ref, if it has a per-tag file key and admin keys under one keyset: the only
 * tag a rekey can start from. A tag from a shared keyset, or one with no admin keys, is null.
 */
export async function rekeyTargetByRef(
  db: D1Database,
  orgId: string,
  mode: Mode,
  ref: string,
): Promise<RekeyTarget | null> {
  const r = await first<Raw>(
    db,
    `SELECT t.id AS tag_id, s.keyset_id, a.key_version AS admin_version, a.rekey_gen,
            s.kek_version AS s_kek_version, s.iv AS s_iv, s.wrapped_dek AS s_wrapped_dek, s.ciphertext AS s_ciphertext,
            a.kek_version AS a_kek_version, a.iv AS a_iv, a.wrapped_dek AS a_wrapped_dek, a.ciphertext AS a_ciphertext
       FROM nfc_tags t
       JOIN nfc_tag_sun s ON s.tag_id = t.id
       JOIN nfc_tag_admin_keys a ON a.tag_id = t.id AND a.keyset_id = s.keyset_id
      WHERE t.org_id = ? AND t.mode = ? AND t.tag_ref = ? AND s.kek_version IS NOT NULL`,
    [orgId, mode, ref],
  );
  if (!r) return null;
  return {
    tagId: r.tag_id,
    keysetId: r.keyset_id,
    adminVersion: r.admin_version,
    gen: r.rekey_gen,
    sun: envelopeOf({
      kek_version: r.s_kek_version,
      iv: r.s_iv,
      wrapped_dek: r.s_wrapped_dek,
      ciphertext: r.s_ciphertext,
    }),
    admin: envelopeOf({
      kek_version: r.a_kek_version,
      iv: r.a_iv,
      wrapped_dek: r.a_wrapped_dek,
      ciphertext: r.a_ciphertext,
    }),
  };
}
