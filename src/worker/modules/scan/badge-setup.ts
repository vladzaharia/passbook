import {
  normaliseSetupCode,
  PRINT_CODE_ALPHABET,
  SETUP_CODE_LENGTH,
} from '../../../shared/print-code.ts';
import { derivedHmacKey, macKeyVersion } from '../../platform/crypto.ts';
import { randomBytes, safeEqual, toHex } from '../../platform/ids.ts';

/** A setup code lives seven days. */
export const SETUP_CODE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const MAC_LABEL = 'badge-setup:v1';
/** The largest multiple of the alphabet size that fits a byte: a byte at or above it is redrawn, so no symbol is likelier. */
const ACCEPT_BELOW = 256 - (256 % PRINT_CODE_ALPHABET.length);

/**
 * Eight symbols of the pass-code alphabet from a CSPRNG, by rejection sampling (no modulo bias). Returns the
 * canonical form without the dash. `source` is for tests only.
 */
export function generateSetupCode(source: (n: number) => Uint8Array = randomBytes): string {
  let code = '';
  while (code.length < SETUP_CODE_LENGTH) {
    for (const b of source(SETUP_CODE_LENGTH * 2)) {
      if (b >= ACCEPT_BELOW) continue;
      code += PRINT_CODE_ALPHABET.charAt(b % PRINT_CODE_ALPHABET.length);
      if (code.length === SETUP_CODE_LENGTH) break;
    }
  }
  return code;
}

/** `XXXX-XXXX`, the form shown and printed. */
export const formatSetupCode = (code: string): string => `${code.slice(0, 4)}-${code.slice(4)}`;

/** What a setup-code MAC binds: the org, the link, when the code was issued, and the code itself. */
export interface SetupMacInput {
  orgId: string;
  badgeId: string;
  issuedAt: number;
  code: string;
}

/**
 * HMAC-SHA256 of `org|badge|issuedAt|code` under the PIN root (`macKeyVersion`, or `version` for a stored
 * code), label `badge-setup:v1`, hex. The code is normalized first, so any spelling gives one MAC.
 * `issuedAt` must be later than the person's `badge_pin_changed_at`, so a code seen before a PIN change is dead.
 */
export async function setupCodeMac(
  env: object,
  input: SetupMacInput,
  version: number = macKeyVersion(env),
): Promise<{ hash: string; macVersion: number }> {
  const code = normaliseSetupCode(input.code);
  if (code === null) throw new TypeError('Not a setup code.');
  const key = await derivedHmacKey(env, MAC_LABEL, version);
  const message = new TextEncoder().encode(
    `${input.orgId}|${input.badgeId}|${input.issuedAt}|${code}`,
  );
  const mac = await crypto.subtle.sign('HMAC', key, message);
  return { hash: toHex(new Uint8Array(mac)), macVersion: version };
}

/** A typed code against a stored one, in constant time, under the root the code was made with. */
export async function setupCodeMatches(
  env: object,
  stored: { hash: string; macVersion: number },
  input: SetupMacInput,
): Promise<boolean> {
  if (normaliseSetupCode(input.code) === null) return false;
  const { hash } = await setupCodeMac(env, input, stored.macVersion);
  return safeEqual(hash, stored.hash);
}
