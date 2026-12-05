/**
 * Seals queued and unsure codes to the server's per-device key (D13-04). Wire format and AAD match
 * `modules/scan/offline-seal.ts`: ephemeral P-256 ECDH to the session's `offlineSeal.spki`, HKDF-SHA256
 * (empty salt, info `scan-offline-seal.v1|<kid>`) to an AES-256-GCM key, AAD `<scannerId>|<idempotencyKey>`.
 * The device keeps only the derived non-extractable key in memory and drops the ephemeral private half,
 * so it cannot reopen what it wrote; a revoke deletes the server key and every ciphertext is dead.
 */
import type { ScanBatchSealSchema } from '../../../shared/contracts/scan-batch-seal.ts';

export type Sealed = import('zod').infer<typeof ScanBatchSealSchema>;

export interface Sealer {
  seal(text: string, aad: string): Promise<Sealed>;
}

const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const;
const encoder = new TextEncoder();

export const toB64 = (b: ArrayBuffer | Uint8Array): string => {
  const u = b instanceof Uint8Array ? b : new Uint8Array(b);
  let s = '';
  for (const x of u) s += String.fromCharCode(x);
  return btoa(s);
};
export const fromB64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** The AES key for one ephemeral private key and the server's SPKI. */
export async function deriveSealKey(
  ephemeralPrivate: CryptoKey,
  spki: string,
  kid: string,
): Promise<CryptoKey> {
  const server = await crypto.subtle.importKey(
    'spki',
    fromB64(spki) as BufferSource,
    ECDH,
    false,
    [],
  );
  const secret = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: server },
    ephemeralPrivate,
    256,
  );
  const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(0),
      info: encoder.encode(`scan-offline-seal.v1|${kid}`),
    },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  );
}

/** A sealer for this session, or null when it carries no seal key or WebCrypto cannot make one: the caller then refuses to persist a code. */
export async function openSealer(session: {
  offlineSeal?: { kid: string; spki: string } | undefined;
}): Promise<Sealer | null> {
  const seal = session.offlineSeal;
  if (!seal || typeof crypto === 'undefined' || !crypto.subtle) return null;
  try {
    const pair = await crypto.subtle.generateKey(ECDH, false, ['deriveBits']);
    const key = await deriveSealKey(pair.privateKey, seal.spki, seal.kid);
    const epk = toB64(await crypto.subtle.exportKey('raw', pair.publicKey));
    return {
      async seal(text, aad) {
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const ct = await crypto.subtle.encrypt(
          { name: 'AES-GCM', iv, additionalData: encoder.encode(aad) },
          key,
          encoder.encode(text),
        );
        return { kid: seal.kid, epk, iv: toB64(iv), ct: toB64(ct) };
      },
    };
  } catch {
    // A malformed key or no ECDH support: null makes the device refuse to queue, which fails closed.
    // biome-ignore lint/suspicious/noConsole: the scanner has no client log; this is the one stable code
    console.error('scan.offline_seal_unavailable');
    return null;
  }
}
