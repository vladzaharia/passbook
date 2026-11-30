const SCHEME_URL = /\b[a-z][a-z0-9+.-]*:\/\/[^\s<>"'`]+/gi;
const OPAQUE_URL = /\b(?:mailto|tel|sms):[^\s<>"'`]+/gi;
const WWW_URL = /(?<![\w./@-])www\.[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:[/?#][^\s<>"'`]*)?/gi;
const EMAIL = /[\w.+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi;
const PHONE = /(?<![\w@./-])\+?\d(?:[\d\s().-]{5,}\d)/g;
const TRAILING = /[.,;:!?)\]}]+$/;

function canonicalUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    const path = u.pathname.replace(/\/+$/, '');
    return `${u.protocol}//${u.host}${path}${u.search}${u.hash}`.replace(/^[a-z]+:/i, (s) =>
      s.toLowerCase(),
    );
  } catch {
    return null;
  }
}

/** Every URL, email address and phone number in a text, in canonical form. */
export function canonicalTargets(text: string): string[] {
  const out = new Set<string>();
  const add = (v: string | null) => {
    if (v) out.add(v);
  };
  const clean = (s: string) => s.replace(TRAILING, '');
  let rest = text;
  const take = (re: RegExp, to: (m: string) => string | null) => {
    rest = rest.replace(re, (m) => {
      add(to(m));
      return ' ';
    });
  };
  take(SCHEME_URL, (m) => canonicalUrl(clean(m)));
  take(OPAQUE_URL, (m) => {
    const c = clean(m);
    const scheme = c.slice(0, c.indexOf(':')).toLowerCase();
    const body = c.slice(scheme.length + 1).split('?')[0] as string;
    return scheme === 'mailto' ? `mailto:${body.toLowerCase()}` : `${scheme}:${phoneDigits(body)}`;
  });
  take(WWW_URL, (m) => canonicalUrl(`https://${clean(m)}`));
  take(EMAIL, (m) => `mailto:${m.toLowerCase()}`);
  take(PHONE, (m) => {
    const digits = phoneDigits(m);
    return digits.replace('+', '').length >= 7 ? `tel:${digits}` : null;
  });
  return [...out];
}

const phoneDigits = (s: string) => s.replace(/[^\d+]/g, '');

/** A tappable target in a barcode message or an action url: only a URL counts. */
function urlTarget(v: unknown): string[] {
  return typeof v === 'string' && /^[a-z][a-z0-9+.-]*:\/\//i.test(v.trim())
    ? canonicalTargets(v.trim())
    : [];
}

function walk(node: unknown, out: Set<string>): void {
  if (Array.isArray(node)) {
    for (const n of node) walk(n, out);
    return;
  }
  if (typeof node !== 'object' || node === null) return;
  const o = node as Record<string, unknown>;
  for (const [k, v] of Object.entries(o)) {
    if ((k === 'value' || k === 'attributedValue') && typeof v === 'string')
      for (const t of canonicalTargets(v)) out.add(t);
    else if (k === 'barcode' || k === 'barcodes') {
      for (const b of Array.isArray(v) ? v : [v])
        for (const t of urlTarget((b as { message?: unknown } | null)?.message)) out.add(t);
    } else if (k === 'featuredActions' && Array.isArray(v)) {
      for (const a of v)
        for (const t of urlTarget((a as { url?: unknown } | null)?.url)) out.add(t);
    } else walk(v, out);
  }
}

/**
 * Every tappable target a pass carries: URLs, emails and phone numbers in field values and
 * `attributedValue`, barcode messages that are URLs, and featured action urls. Canonical form: scheme,
 * lowercased host, path without a trailing slash, `mailto:` and `tel:` for the rest. Sorted, unique.
 */
export function actionableValues(passJson: unknown): string[] {
  const out = new Set<string>();
  walk(passJson, out);
  return [...out].sort();
}
