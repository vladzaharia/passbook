import type { Mode } from '../../../shared/contracts/common.ts';
import { derivedHmacKey } from '../../platform/crypto.ts';
import { toBase64Url, toHex } from '../../platform/ids.ts';

/** The link a Basic tag carries. The ref in it is not the pass's capability: it names the tag only. */
export const WRITE_PREFIX = 'https://passbook.mobile/t/';

const REF = /^[A-Za-z0-9_-]{22}$/;

async function mac(env: object, label: string, parts: string[]): Promise<Uint8Array> {
  const key = await derivedHmacKey(env, label);
  const input = new TextEncoder().encode(JSON.stringify(parts));
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, input));
}

/**
 * The ref of one write: 128 bits of a keyed HMAC of the write id, so it is not guessable and a replayed start
 * answers with the same link. A rewrite is a new write and a new ref; the old ref stops matching.
 */
export async function writeRef(
  env: object,
  orgId: string,
  mode: Mode,
  writeId: string,
): Promise<string> {
  return toBase64Url((await mac(env, 'nfc-tag-write-ref-v1', [orgId, mode, writeId])).slice(0, 16));
}

/** What a tag row keeps of its ref: the door finds the tag by it, a database leak gives no link. */
export async function refHash(
  env: object,
  orgId: string,
  mode: Mode,
  ref: string,
): Promise<string> {
  return toHex(await mac(env, 'nfc-tag-write-ref-hash-v1', [orgId, mode, ref]));
}

/** The ref in a Basic tag's link, or null when the text is anything else. */
export function refOfLink(value: string | undefined): string | null {
  if (!value?.startsWith(WRITE_PREFIX)) return null;
  const ref = value.slice(WRITE_PREFIX.length);
  return REF.test(ref) ? ref : null;
}
