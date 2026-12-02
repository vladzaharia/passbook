// Server and tool side of on-tag records: signing and handle derivation need keys that only the server
// holds. Web code and scanner bundles must not import this file (`tag-record-issue.test.ts` enforces it).
import { bytesToHex, TagRecordError } from './tag-record.ts';
import { type RecordContext, recordSignedInput, type TagRecordMode } from './tag-record-sign.ts';

const SIGN = { name: 'ECDSA', hash: 'SHA-256' } as const;
const b = (data: Uint8Array): BufferSource => data as BufferSource;
const TEXT = new TextEncoder();

export interface HandleInput {
  orgId: string;
  mode: TagRecordMode;
  tagId: string;
  scope: 'pass' | 'user';
  /** The pass id (scope `pass`) or the person's id (scope `user`). */
  subjectId: string;
}

/**
 * `HMAC-SHA256(key, JSON [orgId, mode, tagId, scope, subjectId])[0..8]` as hex. The key is the server's
 * derived `nfc-record-handle-v1` key; scanners never hold it. A JSON array keeps each field's boundary.
 */
export async function deriveRecordHandle(key: Uint8Array, input: HandleInput): Promise<string> {
  if (input.mode !== 'live' && input.mode !== 'test')
    throw new TagRecordError('field', 'mode is live or test');
  const k = await crypto.subtle.importKey('raw', b(key), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  const message = TEXT.encode(
    JSON.stringify([input.orgId, input.mode, input.tagId, input.scope, input.subjectId]),
  );
  return bytesToHex(new Uint8Array(await crypto.subtle.sign('HMAC', k, b(message))).subarray(0, 8));
}

/** Raw r and s (P1363, 64 bytes) over the signed input. The private key must be non-extractable P-256. */
export async function signRecordBody(
  privateKey: CryptoKey,
  ctx: RecordContext,
  body: Uint8Array,
): Promise<Uint8Array> {
  const sig = await crypto.subtle.sign(SIGN, privateKey, b(recordSignedInput(ctx, body)));
  return new Uint8Array(sig);
}
