import { z } from 'zod';
import { TagUidSchema } from '../../../shared/contracts/nfc-tag-read.ts';
import type { SharedPresentation } from '../../../shared/contracts/shared-sun-presentation.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { fromBase64Url, toBase64Url } from '../../platform/ids.ts';

const observation = z.strictObject({ uid: TagUidSchema, url: z.string().min(1).max(1024) });
const agreement = { name: 'ECDH', namedCurve: 'P-256' } as const;
const utf8 = new TextEncoder();
const invalid = () => new ForbiddenError();

export interface ReaderAuthority {
  readerId: string;
  readerGeneration: number;
  writerGeneration: number;
  orgId: string;
  mode: 'test';
  scannerId: string;
  sessionId: string;
  actorDigest: string;
  readerKey: CryptoKey;
  verifierKey: CryptoKey;
}

function decode(encoded: string) {
  const bytes = fromBase64Url(encoded);
  if (toBase64Url(bytes) !== encoded) throw invalid();
  return bytes as BufferSource;
}

export function readerContext(authority: ReaderAuthority, input: SharedPresentation) {
  const { intent, sealed } = input;
  return utf8.encode(
    JSON.stringify([
      'passbook.shared-sun.read',
      1,
      authority.orgId,
      authority.mode,
      authority.scannerId,
      authority.sessionId,
      authority.actorDigest,
      authority.readerId,
      authority.readerGeneration,
      authority.writerGeneration,
      intent.idempotencyKey,
      intent.actionId,
      intent.expiresAt,
      intent.signature,
      sealed.ephemeral,
      sealed.iv,
    ]),
  );
}

export function readerPayload(authority: ReaderAuthority, input: SharedPresentation) {
  return utf8.encode(
    JSON.stringify([toBase64Url(readerContext(authority, input)), input.sealed.ciphertext]),
  );
}

export async function authenticateReader(authority: ReaderAuthority, input: SharedPresentation) {
  const { sealed } = input;
  if (
    authority.mode !== 'test' ||
    authority.readerId !== sealed.readerId ||
    authority.readerGeneration !== sealed.readerGeneration
  )
    throw invalid();
  const signed = readerPayload(authority, input);
  try {
    const ok = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      authority.readerKey,
      decode(sealed.signature),
      signed,
    );
    if (!ok) throw invalid();
  } catch {
    throw invalid();
  }
}

export async function readerSealKey(
  priv: CryptoKey,
  publicPoint: CryptoKey,
  context: Uint8Array,
  use: 'encrypt' | 'decrypt',
) {
  const params = { name: 'ECDH', public: publicPoint };
  const bits = await crypto.subtle.deriveBits(params, priv, 256);
  const seed = await crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  new Uint8Array(bits).fill(0);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: context as BufferSource },
    seed,
    { name: 'AES-GCM', length: 256 },
    false,
    [use],
  );
}

/** Called only after reader authority, signature and existing receipt checks. Raw evidence stays inside the verifier. */
export async function openReader(authority: ReaderAuthority, input: SharedPresentation) {
  const { sealed } = input;
  try {
    const point = await crypto.subtle.importKey(
      'raw',
      decode(sealed.ephemeral),
      agreement,
      false,
      [],
    );
    const context = readerContext(authority, input);
    const key = await readerSealKey(authority.verifierKey, point, context, 'decrypt');
    const clear = new Uint8Array(
      await crypto.subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: decode(sealed.iv),
          additionalData: context,
        },
        key,
        decode(sealed.ciphertext),
      ),
    );
    try {
      const text = new TextDecoder().decode(clear);
      const value = observation.parse(JSON.parse(text));
      if (
        JSON.stringify({ uid: value.uid, url: value.url }) !== text ||
        toBase64Url(utf8.encode(text)) !== toBase64Url(clear)
      )
        throw invalid();
      return value;
    } finally {
      clear.fill(0);
    }
  } catch {
    throw invalid();
  }
}
