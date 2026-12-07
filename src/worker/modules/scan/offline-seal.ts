import type { z } from 'zod';
import type { ScanBatchSealSchema } from '../../../shared/contracts/scan-batch-seal.ts';
import {
  credentialAad,
  decryptSecretText,
  encryptSecret,
  loadKekRing,
} from '../../platform/crypto.ts';
import { fromBase64, toBase64 } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './actor.ts';
import { getSealKey, insertSealKey, type KeyScanner } from './repo-offline-seal.ts';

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

const bytes = (v: unknown): Uint8Array =>
  v instanceof Uint8Array
    ? v
    : v instanceof ArrayBuffer
      ? new Uint8Array(v)
      : Uint8Array.from(v as number[]);

/**
 * The device's public seal key, made on the first session read of a paired door, whatever its offline mode. A revoked scanner gets none,
 * so a read racing a revoke cannot bring the key back.
 */
export async function sealKeyFor(
  ctx: ServiceContext,
  scanner: KeyScanner,
  have: { kid: string; spki: string } | null,
): Promise<{ kid: string; spki: string } | null> {
  if (have) return { kid: have.kid, spki: have.spki };
  const pair = (await crypto.subtle.generateKey(ECDH, true, ['deriveBits'])) as CryptoKeyPair;
  const spki = toBase64(
    new Uint8Array((await crypto.subtle.exportKey('spki', pair.publicKey)) as ArrayBuffer),
  );
  const jwk = JSON.stringify(await crypto.subtle.exportKey('jwk', pair.privateKey));
  const envelope = await encryptSecret(
    await loadKekRing(ctx.env),
    jwk,
    credentialAad(scanner.id, scanner.orgId, KIND),
  );
  const kid = ctx.ids.token(12);
  const made = await insertSealKey(ctx.env.DB, scanner, {
    kid,
    spki,
    envelope,
    now: ctx.clock.now(),
  });
  if (made) return made;
  const row = await getSealKey(ctx.env.DB, scanner.id);
  return row ? { kid: row.kid, spki: row.spki } : null;
}

/** Derives the AES key a door sealed under, from the server's private key and the door's `epk`. */
async function openingKey(priv: CryptoKey, kid: string, epk: Uint8Array) {
  const pub = await crypto.subtle.importKey('raw', epk as BufferSource, ECDH, false, []);
  const secret = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: pub } as unknown as SubtleCryptoDeriveKeyAlgorithm,
    priv,
    256,
  );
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

/** What a seal is for. It is part of the AAD, so a seal made for one purpose never opens as the other. */
export type SealPurpose = 'scan' | 'note';

/** `scan` keeps the shipped AAD `<scannerId>|<idempotencyKey>`; a note target adds its own prefix. */
const aadOf = (purpose: SealPurpose, scannerId: string, idempotencyKey: string) =>
  purpose === 'scan' ? `${scannerId}|${idempotencyKey}` : `note|${scannerId}|${idempotencyKey}`;

export type SealOpener = (idempotencyKey: string, sealed: Sealed) => Promise<string | null>;

/**
 * Opens a device's sealed items, loading its private key once on the first one. A code that cannot be opened
 * is null: no key (revoked or never made), a different key id, another scanner's or item's AAD, a malformed
 * or tampered seal. Nothing but that verdict leaves: the log names no code, key or item. A fault of the
 * server's own (KEK ring, envelope, stored key) is logged as an error and thrown, so the batch fails and the
 * device keeps its queue instead of taking an honest read for unreadable.
 */
export function sealOpener(
  ctx: ServiceContext,
  actor: ScanActor,
  purpose: SealPurpose,
): SealOpener {
  const scanner = actor.scanner;
  let warned = false;
  const unreadable = (why: string): null => {
    // One line per opener (per request): a flood of bad seals does not flood the log.
    if (warned) return null;
    warned = true;
    ctx.log.warn('scan.offline_seal.unreadable', {
      orgId: actor.orgId,
      code: 'OFFLINE_SEAL_UNREADABLE',
      why,
    });
    return null;
  };
  let loaded: Promise<{ kid: string; priv: CryptoKey } | null> | undefined;
  const load = async () => {
    if (!scanner) return null;
    const row = await getSealKey(ctx.env.DB, scanner.id);
    if (!row) return null;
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
      const priv = await crypto.subtle.importKey(
        'jwk',
        JSON.parse(jwk) as JsonWebKey,
        ECDH,
        false,
        ['deriveBits'],
      );
      return { kid: row.kid, priv };
    } catch (e) {
      ctx.log.error('scan.offline_seal.key_unavailable', {
        orgId: actor.orgId,
        code: 'OFFLINE_SEAL_KEY_UNAVAILABLE',
      });
      throw e;
    }
  };
  return async (idempotencyKey, sealed) => {
    if (!scanner) return unreadable('no_scanner');
    loaded ??= load();
    const have = await loaded;
    if (!have) return unreadable('no_key');
    if (have.kid !== sealed.kid) return unreadable('kid_mismatch');
    try {
      const key = await openingKey(have.priv, have.kid, fromBase64(sealed.epk));
      const plain = await crypto.subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: fromBase64(sealed.iv) as BufferSource,
          additionalData: encoder.encode(aadOf(purpose, scanner.id, idempotencyKey)),
        },
        key,
        fromBase64(sealed.ct) as BufferSource,
      );
      const code = new TextDecoder().decode(plain);
      return code.length > 0 && code.length <= 1024 ? code : unreadable('size');
    } catch {
      return unreadable('open_failed');
    }
  };
}

/** One item, opened on its own; `syncBatch` shares a `sealOpener` across the batch. */
export const openSealed = (
  ctx: ServiceContext,
  actor: ScanActor,
  purpose: SealPurpose,
  idempotencyKey: string,
  sealed: Sealed,
): Promise<string | null> => sealOpener(ctx, actor, purpose)(idempotencyKey, sealed);
