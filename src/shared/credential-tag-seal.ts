import { type TagEvidence, TagEvidenceSchema } from './contracts/scan-batch-item.ts';

export const rosterKind = (kid: number) => `scan_tag_roster:test:${kid}`;
export const sealKind = (kid: number) => `scan_tag_seal:test:${kid}`;
export const TAG_SEAL = 'PBTR-EVIDENCE-1';
export const ECDH_TAG = { name: 'ECDH', namedCurve: 'P-256' } as const;
const utf8 = new TextEncoder();

export interface TagRecipient {
  orgId: string;
  mode: 'test';
  scannerId: string;
  idempotencyKey: string;
  kid: number;
}

export const tagAad = (to: TagRecipient) =>
  utf8.encode(
    JSON.stringify([TAG_SEAL, to.orgId, to.mode, to.scannerId, to.idempotencyKey, to.kid]),
  );

export async function tagSealKey(
  priv: CryptoKey,
  pub: CryptoKey,
  to: TagRecipient,
  use: 'encrypt' | 'decrypt',
) {
  const agreement = { name: 'ECDH', public: pub };
  const shared = await crypto.subtle.deriveBits(agreement, priv, 256);
  const base = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(),
      info: tagAad(to),
    },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    [use],
  );
}

export async function sealTagEvidence(pub: CryptoKey, to: TagRecipient, evidence: TagEvidence) {
  if (!Number.isInteger(to.kid) || to.kid < 0 || to.kid > 255)
    throw new RangeError('Invalid seal key.');
  const pair = await crypto.subtle.generateKey(ECDH_TAG, false, ['deriveBits']);
  if (!('publicKey' in pair)) throw new Error('A key pair is required.');
  const raw = await crypto.subtle.exportKey('raw', pair.publicKey);
  if (!('byteLength' in raw) || raw.byteLength !== 65) throw new Error('A raw point is required.');
  const key = await tagSealKey(pair.privateKey, pub, to, 'encrypt');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = utf8.encode(JSON.stringify(TagEvidenceSchema.parse(evidence)));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: tagAad(to) },
    key,
    plaintext,
  );
  const bytes = Uint8Array.of(
    1,
    to.kid,
    ...new Uint8Array(raw),
    ...iv,
    ...new Uint8Array(ciphertext),
  );
  const encoded = btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
  if (encoded.length > 4096) throw new RangeError('The tag receipt is too large.');
  return encoded;
}

export async function tagEntryHash(
  recordId: string,
  catalog: number,
  product: number,
  unit: number,
) {
  const input = utf8.encode(JSON.stringify(['PBTR-ENTRY-1', recordId, catalog, product, unit]));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', input));
  return Array.from(hash.slice(0, 16), (n) => n.toString(16).padStart(2, '0')).join('');
}
