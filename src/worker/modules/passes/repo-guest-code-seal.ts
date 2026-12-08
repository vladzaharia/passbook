import type { Grant, GrantedStatement } from '../../platform/authority.ts';
import { exists } from '../../platform/authority-cond.ts';
import type { Envelope } from '../../platform/crypto.ts';
import { first } from '../../platform/db.ts';
import type { GuestCodeSeal, StoredGuestCodeSeal } from './guest-code-seal.ts';

const bytes = (value: unknown): Uint8Array =>
  value instanceof Uint8Array
    ? value
    : value instanceof ArrayBuffer
      ? new Uint8Array(value)
      : Uint8Array.from(value as number[]);

const COLUMNS = ['pass_id', 'code_digest', 'kek_version', 'iv', 'wrapped_dek', 'ciphertext'];
const values = (passId: string, s: GuestCodeSeal) => [
  passId,
  s.digest,
  s.envelope.kekVersion,
  s.envelope.iv,
  s.envelope.wrappedDek,
  s.envelope.ciphertext,
];

/** A new pass's guest seal, in the create batch: lands only while the pass row exists. The grant supplies org and mode. */
export function insertGuestCodeSeal(
  g: Grant,
  passId: string,
  seal: GuestCodeSeal,
): GrantedStatement {
  return g.insertSelect('pass_guest_code_seals', COLUMNS, values(passId, seal), {
    when: [exists('passes', { id: passId })],
  });
}

/** A new guest code's seal, after the pass update in the same batch: only while the pass is at `version`. */
export function upsertGuestCodeSeal(
  g: Grant,
  passId: string,
  version: number,
  seal: GuestCodeSeal,
): GrantedStatement {
  return g.upsert('pass_guest_code_seals', COLUMNS, values(passId, seal), {
    update: ['code_digest', 'kek_version', 'iv', 'wrapped_dek', 'ciphertext'],
    when: [exists('passes', { id: passId, version })],
  });
}

interface SealRowRaw {
  mode: 'live' | 'test';
  code_digest: string;
  kek_version: number;
  iv: unknown;
  wrapped_dek: unknown;
  ciphertext: unknown;
}

export async function readGuestCodeSeal(
  db: D1Database,
  orgId: string,
  passId: string,
): Promise<StoredGuestCodeSeal | null> {
  const r = await first<SealRowRaw>(
    db,
    `SELECT mode, code_digest, kek_version, iv, wrapped_dek, ciphertext FROM pass_guest_code_seals
     WHERE pass_id = ? AND org_id = ?`,
    [passId, orgId],
  );
  if (!r) return null;
  const envelope: Envelope = {
    kekVersion: r.kek_version,
    iv: bytes(r.iv),
    wrappedDek: bytes(r.wrapped_dek),
    ciphertext: bytes(r.ciphertext),
  };
  return { envelope, digest: r.code_digest, mode: r.mode };
}
