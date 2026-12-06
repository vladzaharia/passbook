import type { PassJson, TemplateManifest } from '../../../passkit/types.ts';
import { ValidationError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { cleanCode, codeKeyOf } from '../scan/codes.ts';

/**
 * Scan codes are stored as a digest with a sealed copy. This file is the pure part of that seam: the
 * column digest, the stored form of a pass JSON (the code replaced by a sentinel) and its inverse.
 * Nothing here reads or writes a database or a key.
 */

/** Column half: `passes.scan_code` holds the digest. Off, it holds the code itself. */
export const SCAN_CODE_AT_REST = false;
/** JSON half: the stored pass JSON holds the sentinel. Off, it holds the code itself. */
export const SCAN_CODE_AT_REST_REDACT = false;

const state = { column: SCAN_CODE_AT_REST, redact: SCAN_CODE_AT_REST_REDACT };

/** The switches in force, read-only. */
export const atRest: Readonly<{ column: boolean; redact: boolean }> = Object.freeze({
  get column() {
    return state.column;
  },
  get redact() {
    return state.redact;
  },
});

/** Tests only (the rule tool refuses any other caller): sets the switches; no argument restores the build values. */
export function setAtRestForTests(next?: { column?: boolean; redact?: boolean }): void {
  state.column = next?.column ?? SCAN_CODE_AT_REST;
  state.redact = next?.redact ?? SCAN_CODE_AT_REST_REDACT;
}

/** A secret that is stored apart from the pass JSON, and the sentinel that stands for it there. */
export interface SecretKind {
  readonly sentinel: string;
  /** The refusal when the JSON to store already contains the sentinel. */
  readonly reserved: () => ValidationError;
}

export const SCAN_CODE_KIND: SecretKind = {
  sentinel: '[[pb-scan-code]]',
  reserved: () => new ValidationError('That value is reserved.', [], 'SCAN_CODE_RESERVED'),
};
export const SCAN_CODE_SENTINEL = SCAN_CODE_KIND.sentinel;

/** The guest slot's kind: the value is derived at emit from the pass's guest row, so storage holds only this. */
export const GUEST_CODE_KIND: SecretKind = {
  sentinel: '[[pb-guest-code]]',
  reserved: () => new ValidationError('That value is reserved.', [], 'SCAN_CODE_RESERVED'),
};
export const GUEST_CODE_SENTINEL = GUEST_CODE_KIND.sentinel;

/** The `pass.quadCode` binding's kind: the text is derived at emit from the pass's live row, so storage holds only this. */
export const QUAD_CODE_KIND: SecretKind = {
  sentinel: '[[pb-quad-code]]',
  reserved: () => new ValidationError('That value is reserved.', [], 'SCAN_CODE_RESERVED'),
};
export const QUAD_CODE_SENTINEL = QUAD_CODE_KIND.sentinel;

declare const storedBrand: unique symbol;
declare const openedBrand: unique symbol;
/** A pass JSON that may be written to the database: the secret is replaced by its sentinel. */
export type StoredPassJson = PassJson & { readonly [storedBrand]: true };
/** A pass JSON with the secret in place, for signing and in-request checks only. */
export type OpenedPassJson = PassJson & { readonly [openedBrand]: true };

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function mapStrings(value: unknown, fn: (s: string) => string): unknown {
  if (typeof value === 'string') return fn(value);
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, fn));
  if (value !== null && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, mapStrings(v, fn)]),
    );
  return value;
}

function containsString(value: unknown, needle: string): boolean {
  let found = false;
  mapStrings(value, (s) => {
    if (s.includes(needle)) found = true;
    return s;
  });
  return found;
}

/** Replaces every case-insensitive occurrence of `secret` in every string with the kind's sentinel. */
export function redactSecret(kind: SecretKind, json: PassJson, secret: string): StoredPassJson {
  if (containsString(json, kind.sentinel)) throw kind.reserved();
  const pattern = new RegExp(escapeRegExp(secret), 'gi');
  return mapStrings(json, (s) => s.replace(pattern, () => kind.sentinel)) as StoredPassJson;
}

/** The inverse of `redactSecret`: puts the secret back in place of the sentinel. */
export function openSecret(kind: SecretKind, stored: PassJson, secret: string): OpenedPassJson {
  return mapStrings(stored, (s) => s.split(kind.sentinel).join(secret)) as OpenedPassJson;
}

/** The sentinel mapped to "": what a reader without the secret compares. */
export function stripSecret(kind: SecretKind, stored: PassJson): PassJson {
  return mapStrings(stored, (s) => s.split(kind.sentinel).join('')) as PassJson;
}

/** The canonical scan code for a typed or read string; throws `SCAN_CODE_INVALID` when it is not one. */
export function canonicalScanCode(raw: string): string {
  const key = codeKeyOf(cleanCode(raw));
  if (key === null) throw new ValidationError('Invalid scan code.', [], 'SCAN_CODE_INVALID');
  return key;
}

/** The value of `passes.scan_code` for a code: its SHA-256 hex digest (the code itself while the column switch is off). */
export async function scanCodeDigest(raw: string): Promise<string> {
  const key = canonicalScanCode(raw);
  return atRest.column ? sha256Hex(key) : key;
}

/** The pass JSON as stored. While the JSON switch is off it is the JSON unchanged. */
export function toStoredPassJson(json: PassJson, code: string): StoredPassJson {
  return (atRest.redact ? redactSecret(SCAN_CODE_KIND, json, code) : json) as StoredPassJson;
}

/** The inverse of `toStoredPassJson`. */
export function openPassJson(stored: PassJson, code: string): OpenedPassJson {
  return (atRest.redact ? openSecret(SCAN_CODE_KIND, stored, code) : stored) as OpenedPassJson;
}

/** A stored pass JSON with the code position emptied, for comparing content without the code. */
export function stripScanCode(stored: PassJson): PassJson {
  return stripSecret(SCAN_CODE_KIND, stored);
}

/** The SHA-256 hex of the code behind a `passes.scan_code` column value. */
export async function codeHashOfColumn(column: string): Promise<string> {
  return isDigestColumn(column) ? column : sha256Hex(column);
}

/** The 32-character roster hash of a `passes.scan_code` column value. */
export async function rosterHashOfColumn(column: string): Promise<string> {
  return (await codeHashOfColumn(column)).slice(0, 32);
}

/** A converted row: the switch is on and the value is a digest. An unconverted row still holds the code. */
function isDigestColumn(column: string): boolean {
  return atRest.column && /^[0-9a-f]{64}$/.test(column);
}

/** Where a guest code's halves are looked for after redaction: the wallet fields the guest input fills, and what came in as input. */
export interface GuestScope {
  /** Keys of the wallet fields bound to the guest input. */
  readonly keys: ReadonlySet<string>;
  /** The supplied input, without the guest slot. */
  readonly input: unknown;
}

/** The keys of the fields a manifest binds, whole, to its guest input. */
export function guestFieldKeys(manifest: TemplateManifest): Set<string> {
  const name = manifest.scan?.roles?.guestCode;
  const keys = new Set<string>();
  if (!name) return keys;
  const whole = new RegExp(`^\\{\\{\\s*${escapeRegExp(name)}\\s*\\}\\}$`);
  for (const b of manifest.bindings) {
    if (!('field' in b.to) || typeof b.value !== 'string' || !whole.test(b.value)) continue;
    for (const k of [b.to.field].flat()) keys.add(k);
  }
  return keys;
}

function scopedStrings(json: unknown, scope: GuestScope): string[] {
  const out: string[] = [];
  mapStrings(scope.input, (s) => {
    out.push(s);
    return s;
  });
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v !== null && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      if (typeof o.key === 'string' && scope.keys.has(o.key))
        out.push(JSON.stringify(o.value ?? ''));
      Object.values(o).forEach(walk);
    }
  };
  walk(json);
  return out;
}

/** A guest code in its spaced and unspaced forms. Both leave the stored JSON, whichever way a template prints it. */
export function toStoredGuestJson<T extends PassJson>(json: T, text: string, scope: GuestScope): T {
  const spaced = redactSecret(GUEST_CODE_KIND, json, text);
  // The sentinel the first pass wrote is not a clash: only the unspaced form is replaced here.
  const pattern = new RegExp(escapeRegExp(text.replace(/\s+/g, '')), 'gi');
  const stored = mapStrings(spaced, (s) => s.replace(pattern, () => GUEST_CODE_KIND.sentinel)) as T;
  // Neither half of the code may be left in the guest fields or the supplied input. The rest of the JSON
  // (dates, ids, URLs) is not looked at: a half is four characters and would match them by chance.
  const halves = text.split(/\s+/).filter((h) => h.length > 0);
  const left = halves.map((h) => new RegExp(escapeRegExp(h), 'i'));
  const checked = scopedStrings(stored, scope);
  if (checked.some((s) => left.some((re) => re.test(s)))) throw GUEST_CODE_KIND.reserved();
  return stored;
}

/** The inverse of `toStoredGuestJson`: the spaced code in place of the sentinel. */
export function openGuestJson<T extends PassJson>(stored: T, text: string): T {
  return openSecret(GUEST_CODE_KIND, stored, text) as unknown as T;
}

/** The guest sentinel mapped to "": what a surface that never shows the code reads. */
export function stripGuestJson<T extends PassJson>(stored: T): T {
  return stripSecret(GUEST_CODE_KIND, stored) as unknown as T;
}

/** True when the JSON holds the guest sentinel. */
export const hasGuestSentinel = (json: unknown): boolean =>
  JSON.stringify(json).includes(GUEST_CODE_SENTINEL);

/** The keys of the fields a manifest binds to `{{pass.quadCode}}`, alone or inside a longer value. */
export function quadFieldKeys(manifest: TemplateManifest): Set<string> {
  const keys = new Set<string>();
  for (const b of manifest.bindings ?? []) {
    if (!('field' in b.to) || typeof b.value !== 'string' || !/pass\.quadCode\b/.test(b.value))
      continue;
    for (const k of [b.to.field].flat()) keys.add(k);
  }
  return keys;
}

/**
 * The QuadCode text (`XXXX XXXX`, also unspaced) leaves the stored JSON, whichever way a template prints it.
 * With a scope, neither half may survive in the fields bound to the code: a form the redaction missed fails
 * closed instead of being stored.
 */
export function toStoredQuadJson<T extends PassJson>(
  json: T,
  text: string,
  scope?: { keys: ReadonlySet<string> },
): T {
  const spaced = redactSecret(QUAD_CODE_KIND, json, text);
  const pattern = new RegExp(escapeRegExp(text.replace(/\s+/g, '')), 'gi');
  const stored = mapStrings(spaced, (s) => s.replace(pattern, () => QUAD_CODE_KIND.sentinel)) as T;
  if (scope) {
    const left = text
      .split(/\s+/)
      .filter((h) => h.length > 0)
      .map((h) => new RegExp(escapeRegExp(h), 'i'));
    const checked = scopedStrings(stored, { keys: scope.keys, input: undefined });
    if (checked.some((s) => left.some((re) => re.test(s)))) throw QUAD_CODE_KIND.reserved();
  }
  return stored;
}

/** The inverse of `toStoredQuadJson`: the text in place of the sentinel. */
export function openQuadJson<T extends PassJson>(stored: T, text: string): T {
  return openSecret(QUAD_CODE_KIND, stored, text) as unknown as T;
}

/** The QuadCode sentinel mapped to "": what a surface that never shows the code reads. */
export function stripQuadJson<T extends PassJson>(stored: T): T {
  return stripSecret(QUAD_CODE_KIND, stored) as unknown as T;
}

/** True when the JSON holds the QuadCode sentinel. */
export const hasQuadSentinel = (json: unknown): boolean =>
  JSON.stringify(json).includes(QUAD_CODE_SENTINEL);
