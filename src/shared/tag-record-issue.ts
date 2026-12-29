// Issuer-only operations. A handle must be reserved against the current assignment before signing.
import { bytesToHex, parseRecordBody, TagRecordError } from './tag-record.ts';
import { type RecordContext, recordSignedInput } from './tag-record-sign.ts';

export function newRecordHandle(): string {
  return bytesToHex(crypto.getRandomValues(new Uint8Array(8)));
}

export async function signRecordBody(
  privateKey: CryptoKey,
  ctx: RecordContext,
  body: Uint8Array,
): Promise<Uint8Array> {
  if (
    privateKey.type !== 'private' ||
    privateKey.extractable ||
    privateKey.algorithm.name !== 'ECDSA' ||
    !('namedCurve' in privateKey.algorithm) ||
    privateKey.algorithm.namedCurve !== 'P-256' ||
    !privateKey.usages.includes('sign')
  )
    throw new TagRecordError('field', 'expected a protected P-256 signing key');
  parseRecordBody(body);
  const input = recordSignedInput(ctx, body);
  const sig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    input as BufferSource,
  );
  return new Uint8Array(sig);
}
