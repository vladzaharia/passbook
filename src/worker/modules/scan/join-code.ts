import { derivedHmacKey } from '../../platform/crypto.ts';
import { toHex } from '../../platform/ids.ts';

/**
 * A door join code is a capability: whoever holds a live one can add a device to that door.
 *
 * Alphabet: Crockford base32 (no I, L, O or U), 32 symbols. Length: 12, so 60 bits of entropy
 * (about 1.2e18 codes). Guessing is bounded by RL_SCAN_PAIR (30 requests per 60 s per address prefix,
 * about 1,800 an hour per /24 or /64, per colo). The miss lockout and the global miss fence do not add a
 * hard ceiling: a locked-out request is still looked up, and the fence only logs. With N live codes one
 * prefix reaches a hit at about 1.6e-15 x N an hour; a v6 /48 (65k /64 buckets) about 1e-10 x N. A door
 * holds at most 20 live codes, and the 30-minute expiry keeps N small.
 *
 * Expiry: 30 minutes. Long enough to walk a team through one door on the QR or link; short enough
 * that a photographed code is dead before the next shift. A manager revokes one sooner.
 */
export const JOIN_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const JOIN_CODE_LENGTH = 12;
export const JOIN_CODE_TTL_MS = 30 * 60_000;
/** Live codes one door holds at a time. */
export const JOIN_CODES_PER_DOOR = 20;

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
