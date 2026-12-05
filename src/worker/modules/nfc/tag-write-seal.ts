import {
  credentialAad,
  decryptSecret,
  type Envelope,
  encryptSecret,
  type KekRing,
} from '../../platform/crypto.ts';
import { randomBytes, toHex } from '../../platform/ids.ts';
import { unreadable } from './keyset-seal.ts';

/**
 * A Basic tag's password at rest: PWD (4 bytes) || PACK (2 bytes), made here, sealed in the platform envelope
 * and bound by AAD to the write row, org and mode. A place of cron keys.rewrap (rewrap-tables.ts). It leaves
 * the Worker once, in the start response of the hold that writes it; nothing else reads it, and it is never logged.
 */
export const writeKind = (mode: string) => `nfc_tag_write:${mode}`;

export interface TagPassword {
  pwd: string;
  pack: string;
}

/** A fresh password: PWD is never all zero or all one, the values a blank tag and a reader's default hold. */
export function newTagPassword(): TagPassword {
  for (;;) {
    const pwd = toHex(randomBytes(4));
    if (pwd !== '00000000' && pwd !== 'ffffffff') return { pwd, pack: toHex(randomBytes(2)) };
  }
}

const aadOf = (id: string, orgId: string, mode: string) =>
  credentialAad(id, orgId, writeKind(mode));

export const sealTagPassword = (
  ring: KekRing,
  s: { id: string; orgId: string; mode: string },
  p: TagPassword,
) => {
  const bytes = new Uint8Array(6);
  bytes.set(Uint8Array.from(p.pwd.match(/../g) ?? [], (h) => Number.parseInt(h, 16)));
  bytes.set(
    Uint8Array.from(p.pack.match(/../g) ?? [], (h) => Number.parseInt(h, 16)),
    4,
  );
  return encryptSecret(ring, bytes, aadOf(s.id, s.orgId, s.mode));
};

export async function openTagPassword(
  ring: KekRing,
  s: { id: string; orgId: string; mode: string },
  e: Envelope,
): Promise<TagPassword> {
  let plain: Uint8Array;
  try {
    plain = await decryptSecret(ring, e, aadOf(s.id, s.orgId, s.mode));
  } catch {
    throw unreadable();
  }
  if (plain.length !== 6) throw unreadable();
  return { pwd: toHex(plain.slice(0, 4)), pack: toHex(plain.slice(4)) };
}
