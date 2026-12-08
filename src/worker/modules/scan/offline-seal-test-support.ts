import { fromBase64, toBase64 } from '../../platform/ids.ts';

const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const;
const enc = new TextEncoder();

/** What a door does: an ephemeral pair, ECDH to the session's key, HKDF, one AES-GCM seal. */
export async function seal(spki: string, kid: string, code: string, aad: string) {
  const eph = await crypto.subtle.generateKey(ECDH, true, ['deriveBits']);
  const server = await crypto.subtle.importKey(
    'spki',
    fromBase64(spki) as BufferSource,
    ECDH,
    false,
    [],
  );
  const secret = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: server } as unknown as SubtleCryptoDeriveKeyAlgorithm,
    (eph as CryptoKeyPair).privateKey,
    256,
  );
  const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
  const aes = await crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(0),
      info: enc.encode(`scan-offline-seal.v1|${kid}`),
    },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: enc.encode(aad) },
      aes,
      enc.encode(code),
    ),
  );
  const epk = new Uint8Array(
    (await crypto.subtle.exportKey('raw', (eph as CryptoKeyPair).publicKey)) as ArrayBuffer,
  );
  return { kid, epk: toBase64(epk), iv: toBase64(iv), ct: toBase64(ct) };
}
