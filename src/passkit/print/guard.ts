/**
 * The credential guard (01 4.2): every string the engine places is checked here first, and the
 * scene guard checks each slot's drawn text again. A string that equals or contains a door
 * credential, or names a capability URL, never reaches the scene.
 */

import { CLAIM_LINK, hasCapability } from '../../shared/capability-patterns.ts';

/** What the worker knows is secret for this pass. Omit the lookup value when it is public. */
export interface Credentials {
  scanCode?: string | null;
  serial?: string | null;
  /** Barcode messages and alt texts. */
  barcodeMessages?: readonly (string | null | undefined)[];
  /** The non-public lookup value. */
  lookup?: string | null;
  /** The print code: allowed only in `code` and the claim link; `typed` carries the QuadCode instead. */
  printCode?: string | null;
  /** Holder links, bundle links, the print link, join links, the wallet web-service URL. */
  capabilityUrls?: readonly (string | null | undefined)[];
  /** Any other capability token. */
  tokens?: readonly (string | null | undefined)[];
}

/** Where the string goes: the print code is let through only into these. */
export type GuardPlace = 'text' | 'code' | 'typed' | 'claim';

/** Compatibility forms folded, accents and invisible format characters gone: what a pen draws. */
const fold = (s: string): string => s.normalize('NFKD').replace(/[\p{M}\p{Cf}]/gu, '');

/** Cyrillic and Greek capitals that draw as a Latin letter, by their Latin skeleton. */
const SKELETON: Record<string, string> = {
  ...Object.fromEntries(
    [...'АВСЕНКМОРТХУІЈЅӀ'].map((c, i) => [c, [...'ABCEHKMOPTXYIJSI'][i] as string]),
  ),
  ...Object.fromEntries(
    [...'ΑΒΕΖΗΙΚΜΝΟΡΤΥΧ'].map((c, i) => [c, [...'ABEZHIKMNOPTYX'][i] as string]),
  ),
};
const skeleton = (s: string): string =>
  s.replace(/[\u0370-\u03ff\u0400-\u04ff]/g, (c) => SKELETON[c] ?? c);

/**
 * Folded, upper case, look-alike letters as Latin, and dashes, spaces and the separators `.` `/` `_`
 * `·` gone: the door ignores them, a pen can swap them, so the guard does too.
 */
export const normalise = (s: string): string =>
  skeleton(fold(s).toUpperCase()).replace(/[\p{Pd}\s._/·]+/gu, '');

/** Below this length a credential matches only as a whole token, never inside another word. */
const SUBSTRING_MIN = 4;

/** Whether some run of consecutive tokens, joined, is the secret: "A B 1" is "AB1". */
function joined(tokens: string[], secret: string): boolean {
  const words = tokens.map(normalise).filter((t) => t !== '');
  for (let i = 0; i < words.length; i++) {
    let run = '';
    for (let j = i; j < words.length && run.length < secret.length; j++) {
      run += words[j];
      if (run === secret) return true;
    }
  }
  return false;
}

function hits(value: string, secret: string): boolean {
  const s = normalise(secret);
  if (!s) return false;
  if (s.length < SUBSTRING_MIN) return joined(fold(value).split(/[^\p{L}\p{N}]+/u), s);
  const v = normalise(value);
  // An all-digit credential inside a longer number is a different number (a phone, a room).
  if (/^\d+$/.test(s)) return new RegExp(`(?<!\\d)${s}(?!\\d)`).test(v.replace(GROUPING, ''));
  return v.includes(s);
}

/** Digit grouping marks left after folding: comma, apostrophes, prime and the Arabic thousands separator. */
const GROUPING = /[,'\u2018\u2019\u02BC\u2032\u066C]/g;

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
  if (hasCapability(place === 'claim' ? plain.replace(CLAIM_LINK, '') : plain)) return undefined;
  const secrets = [
    ...list([creds.scanCode, creds.serial, creds.lookup]),
    ...list(creds.barcodeMessages),
    ...list(creds.capabilityUrls),
    ...list(creds.tokens),
  ];
  // The code carries the print code: only a value that is a credential is refused, since a short
  // one could occur by chance inside a random print code.
  if (place === 'code' || place === 'typed') {
    const v = normalise(value);
    if (secrets.some((s) => normalise(s) === v)) return undefined;
    // The typed text is the QuadCode; the full key stays in the symbol and never prints as text.
    const key = creds.printCode ? normalise(creds.printCode) : '';
    return place === 'typed' && key !== '' && v.includes(key) ? undefined : value;
  }
  if (secrets.some((s) => hits(value, s))) return undefined;
  const code = creds.printCode;
  if (code && place === 'text' && hits(value, code)) return undefined;
  // The print code is allowed in the claim link's fragment only, never elsewhere in it.
  if (code && place === 'claim' && hits(plain.replace(CLAIM_LINK, ''), code)) return undefined;
  return value;
}
