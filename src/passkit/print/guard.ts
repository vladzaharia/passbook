/**
 * The credential guard (01 4.2): every string the engine places is checked here first. A string that
 * equals or contains a door credential, or names a capability URL, never reaches the scene.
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
 * Paths of the public capability routes: holder, bundle, join, tag, device, wallet, preview. Only a
 * path (after a slash) counts, so "Hall B/Mezzanine" still prints.
 */
const CAPABILITY =
  /\/(?:p|b|j|t|d|join|invite|invites|preview)\/[a-z0-9_-]{6,}|\/w\/i\/|\/wallet\/v1\/|\/print\/(?:pdf|drawn)\b/i;
/** The claim link carries the print code in its fragment: allowed only as the claim QR (01 4.3). */
const CLAIM = /\/a#p[a-z2-7]{6,}/i;

/** Uppercase with spaces and hyphens gone: the door ignores both, so the guard does too. */
export const normalise = (s: string): string => s.toUpperCase().replace(/[\s -]+/g, '');

/** Below this length a credential matches only as a whole token, never inside another word. */
const SUBSTRING_MIN = 4;

function hits(value: string, secret: string): boolean {
  const s = normalise(secret);
  if (!s) return false;
  if (s.length >= SUBSTRING_MIN) return normalise(value).includes(s);
  return value.split(/[^\p{L}\p{N}]+/u).some((t) => t !== '' && normalise(t) === s);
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
  if (CAPABILITY.test(value) || (place !== 'claim' && CLAIM.test(value))) return undefined;
  const secrets = [
    ...list([creds.scanCode, creds.serial, creds.lookup]),
    ...list(creds.barcodeMessages),
    ...list(creds.capabilityUrls),
    ...list(creds.tokens),
  ];
  if (secrets.some((s) => hits(value, s))) return undefined;
  const code = creds.printCode;
  if (code && place === 'text' && hits(value, code)) return undefined;
  // The print code is allowed in the claim link's fragment only, never elsewhere in it.
  if (code && place === 'claim' && hits(value.replace(CLAIM, ''), code)) return undefined;
  return value;
}
