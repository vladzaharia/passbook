/**
 * The credential guard (01 4.2): every string the engine places is checked here first, and the
 * scene guard checks each slot's drawn text again. A string that equals or contains a door
 * credential, or names a capability URL, never reaches the scene.
 */

/** What the worker knows is secret for this pass. Omit the lookup value when it is public. */
export interface Credentials {
  scanCode?: string | null;
  serial?: string | null;
  /** Barcode messages and alt texts. */
  barcodeMessages?: readonly (string | null | undefined)[];
  /** The non-public lookup value. */
  lookup?: string | null;
  /** The print code: allowed only in `code`, `typed` and the claim link. */
  printCode?: string | null;
  /** Holder links, bundle links, the print link, join links, the wallet web-service URL. */
  capabilityUrls?: readonly (string | null | undefined)[];
  /** Any other capability token. */
  tokens?: readonly (string | null | undefined)[];
}

/** Where the string goes: the print code is let through only into these. */
export type GuardPlace = 'text' | 'code' | 'typed' | 'claim';

/**
 * The public capability routes of `src/worker/app-routes-public.ts`: a token path takes a token of
 * 16 or more characters (`isTokenShape`), the issued-pass and web-service prefixes are fixed. No
 * shared route constant is importable here, so the shapes live in this file. "Hall A/B/Center" prints.
 */
const CAPABILITY =
  /\/(?:p|b|j|t|d|join|invite|preview)\/[A-Za-z0-9_-]{16,}|\/w\/i\/|\/wallet\/v1\//i;
/** The claim link carries the print code in its fragment: allowed only as the claim QR (01 4.3). */
const CLAIM = /\/a#p[a-z2-7]{6,}/i;

/** Compatibility forms folded, accents and invisible format characters gone: what a pen draws. */
const fold = (s: string): string => s.normalize('NFKD').replace(/[\p{M}\p{Cf}]/gu, '');

/** Folded, dashes and spaces gone, upper case: the door ignores all of them, so the guard does too. */
export const normalise = (s: string): string =>
  fold(s)
    .replace(/[\p{Pd}\s]+/gu, '')
    .toUpperCase();

/** Below this length a credential matches only as a whole token, never inside another word. */
const SUBSTRING_MIN = 4;

function hits(value: string, secret: string): boolean {
  const s = normalise(secret);
  if (!s) return false;
  if (s.length < SUBSTRING_MIN)
    return fold(value)
      .split(/[^\p{L}\p{N}]+/u)
      .some((t) => t !== '' && normalise(t) === s);
  const v = normalise(value);
  // An all-digit credential inside a longer number is a different number (a phone, a room).
  if (/^\d+$/.test(s)) return new RegExp(`(?<!\\d)${s}(?!\\d)`).test(v);
  return v.includes(s);
}

const list = (xs: readonly (string | null | undefined)[] | undefined): string[] =>
  (xs ?? []).filter((x): x is string => typeof x === 'string' && x.trim() !== '');

/** The value if it may be placed at `place`, otherwise undefined. */
export function guard(
  value: string | undefined,
  creds: Credentials,
  place: GuardPlace = 'text',
): string | undefined {
  if (value === undefined || value.trim() === '') return undefined;
  const plain = fold(value);
  if (CAPABILITY.test(plain) || (place !== 'claim' && CLAIM.test(plain))) return undefined;
  const secrets = [
    ...list([creds.scanCode, creds.serial, creds.lookup]),
    ...list(creds.barcodeMessages),
    ...list(creds.capabilityUrls),
    ...list(creds.tokens),
  ];
  // The code and the typed code carry the print code: only a value that is a credential is refused,
  // since a short one could occur by chance inside a random print code.
  if (place === 'code' || place === 'typed') {
    const v = normalise(value);
    return secrets.some((s) => normalise(s) === v) ? undefined : value;
  }
  if (secrets.some((s) => hits(value, s))) return undefined;
  const code = creds.printCode;
  if (code && place === 'text' && hits(value, code)) return undefined;
  // The print code is allowed in the claim link's fragment only, never elsewhere in it.
  if (code && place === 'claim' && hits(plain.replace(CLAIM, ''), code)) return undefined;
  return value;
}
