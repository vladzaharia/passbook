import { derivedHmacKey } from '../../platform/crypto.ts';
import { toHex } from '../../platform/ids.ts';

/**
 * A door join code is a capability: whoever holds a live one can add a device to that door.
 *
 * Alphabet: Crockford base32 (no I, L, O or U), 32 symbols. Length: 12, so 60 bits of entropy
 * (about 1.2e18 codes). Guessing is bounded by the pair rate limits (30 misses an hour per address
 * prefix, a global miss flood fence), which leaves a hit probability below 1e-14 per hour per
 * address even against a thousand live codes.
 *
 * Expiry: 30 minutes. Long enough to walk a team through one door on the QR or link; short enough
 * that a photographed code is dead before the next shift. A manager revokes one sooner.
 */
export const JOIN_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const JOIN_CODE_LENGTH = 12;
export const JOIN_CODE_TTL_MS = 30 * 60_000;

export function newJoinCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(JOIN_CODE_LENGTH));
  return Array.from(bytes, (b) => JOIN_CODE_ALPHABET[b & 31]).join('');
}

/** Upper-case, drop separators, Crockford I/L to 1 and O to 0. Null when it cannot be a join code. */
export function normalizeJoinCode(raw: string): string | null {
  const code = raw
    .toUpperCase()
    .replace(/[\s\-_.]/g, '')
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0');
  return code.length === JOIN_CODE_LENGTH &&
    [...code].every((ch) => JOIN_CODE_ALPHABET.includes(ch))
    ? code
    : null;
}

/** HMAC-SHA256(K_join, code), hex: a leaked table cannot be inverted offline. */
export async function hashJoinCode(env: object, code: string): Promise<string> {
  const key = await derivedHmacKey(env, 'scan-join-code.v1');
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(code));
  return toHex(new Uint8Array(mac));
}
