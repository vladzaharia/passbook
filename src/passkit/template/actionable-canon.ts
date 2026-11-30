const SCHEME_URL = /\b[a-z][a-z0-9+.-]*:\/\/[^\s<>"'`]+/gi;
const OPAQUE_URL = /\b(?:mailto|tel|sms):(?:\{\{[^}]*\}\}|[^\s<>"'`])+/gi;
const PHONE_BODY = /^[\d+\-().\s]+$/;
const WWW_URL =
  /(?<![\p{L}\p{N}_./@-])www\.[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+(?:[/?#][^\s<>"'`]*)?/giu;
const EMAIL = /[\p{L}\p{N}_.+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/giu;
/** A schemeless domain with an alphabetic TLD: Wallet's data detectors link these in text. */
const DOMAIN =
  /(?<![\p{L}\p{N}.-])[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.(?:xn--[a-z0-9-]+|\p{L}{2,})(?![\p{L}\p{N}-])(?::\d+)?(?:[/?#][^\s<>"'`]*)?/giu;
const PHONE = /(?<![\w@./-])\+?\d(?:[\d\s().-]{5,}\d)/g;
const TRAILING = /[.,;:!?)\]}]+$/;
const BARE_DOMAIN = /^[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+(?::\d+)?(?:[/?#]\S*)?$/iu;
const ANY_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** Marks a target that is never known: it has userinfo or does not parse. The value is the raw text. */
export const UNSAFE = 'unsafe:';
/** Marks a barcode payload with a scheme the other forms do not read (`WIFI:`, `javascript:`). Raw text. */
export const OPAQUE = 'opaque:';

/** Invisible characters drop; full-width and compatibility forms fold to ASCII, ideographic stops to `.`. */
const fold = (s: string) =>
  s
    .replace(/\p{Default_Ignorable_Code_Point}/gu, '')
    .normalize('NFKC')
    .replace(/[\u3002\uff0e\uff61]/g, '.');

export type Slot = 'text' | 'barcode' | 'action';
/**
 * A target and the slot it sits in. `id` marks a template binding the gate cannot reduce to its targets:
 * it is known only when the base has the same id or the member typed `target` (the binding text).
 */
export interface SlotTarget {
  target: string;
  slot: Slot;
  id?: string;
}

function canonicalUrl(raw: string): string {
  try {
    const u = new URL(raw);
    if (u.username || u.password) return `${UNSAFE}${raw}`;
    const path = u.pathname.replace(/\/+$/, '');
    return `${u.protocol}//${u.host}${path}${u.search}${u.hash}`.replace(/^[a-z]+:/i, (s) =>
      s.toLowerCase(),
    );
  } catch {
    return `${UNSAFE}${raw}`;
  }
}

/** A template expression ends a literal: `https://x.test/l?c={{a}}` counts as `https://x.test/l?c=`. */
const literalPart = (s: string) => {
  const i = s.indexOf('{{');
  return i < 0 ? s : s.slice(0, i);
};

const phoneDigits = (s: string) => s.replace(/[^\d+]/g, '');

/** Every URL, email address and phone number in a text, in canonical form. */
export function canonicalTargets(text: string): string[] {
  const out = new Set<string>();
  const add = (v: string | null) => {
    if (v) out.add(v);
  };
  const clean = (s: string) => literalPart(s).replace(TRAILING, '');
  let rest = fold(text);
  const take = (re: RegExp, to: (m: string) => string | null) => {
    rest = rest.replace(re, (m) => {
      add(to(m));
      return ' ';
    });
  };
  take(SCHEME_URL, (m) => canonicalUrl(clean(m)));
  take(OPAQUE_URL, (m) => {
    // A path stands for a character here too. Only a plain number reduces to digits; any other body
    // (an address, `/open?addresses=`) stays whole with its query: `?cc=` adds a recipient.
    const c = m.replace(/\{\{[^}]*\}\}/g, 'x').replace(TRAILING, '');
    const scheme = c.slice(0, c.indexOf(':')).toLowerCase();
    const [body = '', ...q] = c.slice(scheme.length + 1).split('?');
    if (body === '') return `${UNSAFE}${c}`;
    if (scheme !== 'mailto' && PHONE_BODY.test(body)) return `${scheme}:${phoneDigits(body)}`;
    return `${scheme}:${body.toLowerCase()}${q.length > 0 ? `?${q.join('?').toLowerCase()}` : ''}`;
  });
  // A template path stands for at least one character: `{{a}}.evil.com` renders as a domain.
  rest = rest.replace(/\{\{[^}]*\}\}/g, 'x');
  take(WWW_URL, (m) => canonicalUrl(`https://${clean(m)}`));
  take(EMAIL, (m) => `mailto:${m.toLowerCase()}`);
  take(DOMAIN, (m) => canonicalUrl(`https://${clean(m)}`));
  take(PHONE, (m) => {
    const digits = phoneDigits(m);
    return digits.replace('+', '').length >= 7 ? `tel:${digits}` : null;
  });
  return [...out];
}

/** Targets of a barcode message or an action url: any scheme, `www.` or a bare domain counts. */
export function strictTargets(v: unknown): string[] {
  if (typeof v !== 'string') return [];
  const t = fold(v.trim());
  const found = canonicalTargets(t);
  if (found.length > 0) return found;
  if (BARE_DOMAIN.test(literalPart(t))) return canonicalTargets(`https://${t}`);
  return ANY_SCHEME.test(t) ? [`${OPAQUE}${t}`] : [];
}

export const isRec = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Every string in a JSON value, object keys included: a lookup renders its keys as JSON text. */
export function strings(node: unknown, out: string[]): void {
  if (typeof node === 'string') out.push(node);
  else if (Array.isArray(node)) for (const n of node) strings(n, out);
  else if (isRec(node))
    for (const [k, n] of Object.entries(node)) {
      out.push(k);
      strings(n, out);
    }
}
