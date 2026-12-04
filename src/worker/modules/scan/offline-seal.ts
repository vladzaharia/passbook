import type { z } from 'zod';
import type { ScanBatchSealSchema } from '../../../shared/contracts/scan-session.ts';
import {
  credentialAad,
  decryptSecretText,
  encryptSecret,
  loadKekRing,
} from '../../platform/crypto.ts';
import { first, run } from '../../platform/db.ts';
import { fromBase64, toBase64 } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './actor.ts';

/**
 * Offline queue seal (D13-04). Each paired device has a server-held P-256 key. The device derives an AES-GCM
 * key from its own ephemeral key pair and the server's public key (ECDH, then HKDF), seals each code under it
 * and drops the private half, so it cannot reopen what it queued. Revoking the device deletes the key row
 * (trigger `scan_offline_seal_keys_revoke`), and every ciphertext is dead.
 *   shared secret --HKDF-SHA256(salt empty, info `scan-offline-seal.v1|<kid>`)--> AES-256-GCM key
 *   AAD `<scannerId>|<idempotencyKey>`; `epk` is the raw uncompressed point, `spki` the SPKI DER, all base64.
 */
const KIND = 'scan-offline-seal.v1';
const encoder = new TextEncoder();
const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const;

export type Sealed = z.infer<typeof ScanBatchSealSchema>;
type KeyScanner = { id: string; orgId: string; mode: string };

const bytes = (v: unknown): Uint8Array =>
  v instanceof Uint8Array
    ? v
    : v instanceof ArrayBuffer
      ? new Uint8Array(v)
      : Uint8Array.from(v as number[]);

interface Row {
  kid: string;
  spki: string;
  kek_version: number;
  iv: unknown;
  wrapped_dek: unknown;
  ciphertext: unknown;
}

const rowOf = (ctx: ServiceContext, scannerId: string) =>
  first<Row>(
    ctx.env.DB,
    'SELECT kid, spki, kek_version, iv, wrapped_dek, ciphertext FROM scan_offline_seal_keys WHERE scanner_id = ?1',
    [scannerId],
  );

/**
 * The device's public seal key, made on the first session read with offline on. A revoked scanner gets none,
 * so a read racing a revoke cannot bring the key back.
 */
export async function sealKeyFor(
  ctx: ServiceContext,
  scanner: KeyScanner,
): Promise<{ kid: string; spki: string } | null> {
  const have = await rowOf(ctx, scanner.id);
  if (have) return { kid: have.kid, spki: have.spki };
  const pair = await crypto.subtle.generateKey(ECDH, true, ['deriveBits']);
  const spki = toBase64(new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey)));
  const jwk = JSON.stringify(await crypto.subtle.exportKey('jwk', pair.privateKey));
  const envelope = await encryptSecret(
    await loadKekRing(ctx.env),
    jwk,
    credentialAad(scanner.id, scanner.orgId, KIND),
  );
  const kid = ctx.ids.token(12);
  await run(
    ctx.env.DB,
    `INSERT OR IGNORE INTO scan_offline_seal_keys
       (scanner_id, org_id, mode, kid, kek_version, iv, wrapped_dek, ciphertext, spki, created_at)
     SELECT id, org_id, mode, ?2, ?3, ?4, ?5, ?6, ?7, ?8 FROM scanners
     WHERE id = ?1 AND org_id = ?9 AND mode = ?10 AND revoked_at IS NULL`,
    [
      scanner.id,
      kid,
      envelope.kekVersion,
      envelope.iv,
      envelope.wrappedDek,
      envelope.ciphertext,
      spki,
      ctx.clock.now(),
      scanner.orgId,
      scanner.mode,
    ],
  );
  const row = await rowOf(ctx, scanner.id);
  return row ? { kid: row.kid, spki: row.spki } : null;
}

/** Derives the AES key a door sealed under, from the server's private key and the door's `epk`. */
async function openingKey(privateJwk: JsonWebKey, kid: string, epk: Uint8Array) {
  const priv = await crypto.subtle.importKey('jwk', privateJwk, ECDH, false, ['deriveBits']);
  const pub = await crypto.subtle.importKey('raw', epk as BufferSource, ECDH, false, []);
  const secret = await crypto.subtle.deriveBits({ name: 'ECDH', public: pub }, priv, 256);
  const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(0),
      info: encoder.encode(`${KIND}|${kid}`),
    },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  );
}

/**
 * The code a sealed item carries, or null when it cannot be opened: no key (revoked or never made), a
 * different key id, another scanner's or item's AAD, or a tampered ciphertext. Nothing but the verdict
 * "unreadable" leaves: the log names no code, key or item.
 */
export async function openSealed(
  ctx: ServiceContext,
  actor: ScanActor,
  idempotencyKey: string,
  sealed: Sealed,
): Promise<string | null> {
  const scanner = actor.scanner;
  const unreadable = (why: string): null => {
    ctx.log.warn('scan.offline_seal.unreadable', {
      orgId: actor.orgId,
      code: 'OFFLINE_SEAL_UNREADABLE',
      why,
    });
    return null;
  };
  if (!scanner) return unreadable('no_scanner');
  const row = await rowOf(ctx, scanner.id);
  if (!row || row.kid !== sealed.kid) return unreadable('no_key');
  try {
    const jwk = await decryptSecretText(
      await loadKekRing(ctx.env),
      {
        kekVersion: row.kek_version,
        iv: bytes(row.iv),
        wrappedDek: bytes(row.wrapped_dek),
        ciphertext: bytes(row.ciphertext),
      },
      credentialAad(scanner.id, scanner.orgId, KIND),
    );
    const key = await openingKey(JSON.parse(jwk) as JsonWebKey, row.kid, fromBase64(sealed.epk));
    const plain = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: fromBase64(sealed.iv) as BufferSource,
        additionalData: encoder.encode(`${scanner.id}|${idempotencyKey}`),
      },
      key,
      fromBase64(sealed.ct) as BufferSource,
    );
    const code = new TextDecoder().decode(plain);
    return code.length > 0 && code.length <= 1024 ? code : unreadable('size');
  } catch {
    return unreadable('open_failed');
  }
}
