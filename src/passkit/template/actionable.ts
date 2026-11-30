const SCHEME_URL = /\b[a-z][a-z0-9+.-]*:\/\/[^\s<>"'`]+/gi;
const OPAQUE_URL = /\b(?:mailto|tel|sms):[^\s<>"'`]+/gi;
const WWW_URL = /(?<![\w./@-])www\.[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:[/?#][^\s<>"'`]*)?/gi;
const EMAIL = /[\w.+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi;
const PHONE = /(?<![\w@./-])\+?\d(?:[\d\s().-]{5,}\d)/g;
const TRAILING = /[.,;:!?)\]}]+$/;

/** Marks a target that is never known: it has userinfo or does not parse. The value is the raw text. */
export const UNSAFE = 'unsafe:';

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

/** Every URL, email address and phone number in a text, in canonical form. */
export function canonicalTargets(text: string): string[] {
  const out = new Set<string>();
  const add = (v: string | null) => {
    if (v) out.add(v);
  };
  const clean = (s: string) => literalPart(s).replace(TRAILING, '');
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
    if (body === '') return null;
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

export type Slot = 'text' | 'barcode' | 'action';
export interface SlotTarget {
  target: string;
  slot: Slot;
}

const BARE_DOMAIN = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?(?:[/?#]\S*)?$/i;

/** Targets of a barcode message or an action url: any scheme, `www.` or a bare domain counts. */
function strictTargets(v: unknown): string[] {
  if (typeof v !== 'string') return [];
  const t = v.trim();
  const found = canonicalTargets(t);
  if (found.length > 0) return found;
  return BARE_DOMAIN.test(literalPart(t)) ? canonicalTargets(`https://${t}`) : [];
}

const isRec = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function walk(node: unknown, out: SlotTarget[]): void {
  if (Array.isArray(node)) {
    for (const n of node) walk(n, out);
    return;
  }
  if (!isRec(node)) return;
  const push = (targets: string[], slot: Slot) => {
    for (const target of targets) out.push({ target, slot });
  };
  for (const [k, v] of Object.entries(node)) {
    if ((k === 'value' || k === 'attributedValue') && typeof v === 'string')
      push(canonicalTargets(v), 'text');
    else if (k === 'barcode' || k === 'barcodes') {
      for (const b of Array.isArray(v) ? v : [v])
        push(strictTargets(isRec(b) ? b.message : null), 'barcode');
    } else if (k === 'featuredActions' && Array.isArray(v)) {
      for (const a of v) push(strictTargets(isRec(a) ? a.url : null), 'action');
    } else walk(v, out);
  }
}

function strings(node: unknown, out: string[]): void {
  if (typeof node === 'string') out.push(node);
  else if (Array.isArray(node)) for (const n of node) strings(n, out);
  else if (isRec(node)) for (const n of Object.values(node)) strings(n, out);
}

const bindingSlot = (to: unknown): Slot => {
  if (!isRec(to)) return 'text';
  if ('barcode' in to) return 'barcode';
  if ('action' in to || 'pointer' in to) return 'action';
  return 'text';
};

/** Names a binding expression reads: the head of every `{{ name ... }}`. */
const refsOf = (expr: string) =>
  [...expr.matchAll(/\{\{\s*([A-Za-z_]\w*)/g)].map((m) => m[1] as string);

/**
 * Targets in a template manifest: binding exprs (the literal parts), and every string of the inputs
 * and lookups (defaults, samples, tables). An input a barcode or action binding reads carries that slot.
 */
function manifestTargets(manifest: unknown, out: SlotTarget[]): void {
  if (!isRec(manifest)) return;
  const props =
    isRec(manifest.inputs) && isRec(manifest.inputs.properties) ? manifest.inputs.properties : {};
  const slotOf = new Map<string, Slot>();
  const push = (strs: string[], slot: Slot, strict: boolean) => {
    for (const s of strs)
      for (const target of strict && slot !== 'text' ? strictTargets(s) : canonicalTargets(s))
        out.push({ target, slot });
  };
  for (const b of Array.isArray(manifest.bindings) ? manifest.bindings : []) {
    if (!isRec(b)) continue;
    const slot = bindingSlot(b.to);
    const strs: string[] = [];
    strings(b.value, strs);
    push(strs, slot, true);
    if (slot !== 'text') for (const s of strs) for (const r of refsOf(s)) slotOf.set(r, slot);
  }
  for (const [name, spec] of Object.entries(props)) {
    const strs: string[] = [];
    strings(spec, strs);
    const slot = slotOf.get(name) ?? 'text';
    push(strs, slot, true);
    if (slot !== 'text') push(strs, 'text', false);
  }
  const rest: string[] = [];
  strings(manifest.lookups, rest);
  push(rest, 'text', false);
  const lookupSlots = new Set([...slotOf.values()]);
  if (lookupSlots.size > 0 && rest.length > 0) {
    // A lookup a barcode or action binding reads can end up there; count it in that slot too.
    for (const s of lookupSlots) push(rest, s, true);
  }
}

/**
 * Every tappable target of a pass or draft, with the slot it sits in. Pass `manifest` to include the
 * template's bindings, input defaults and lookups, which render into the pass at issue.
 */
export function slotTargets(passJson: unknown, manifest?: unknown): SlotTarget[] {
  const out: SlotTarget[] = [];
  walk(passJson, out);
  manifestTargets(manifest, out);
  return out;
}

/**
 * Every tappable target a pass carries: URLs, emails and phone numbers in field values and
 * `attributedValue`, barcode messages and featured action urls (any scheme, `www.` or bare domain).
 * Canonical form: scheme, lowercased host, path without a trailing slash, `mailto:` and `tel:` for the
 * rest. A URL with userinfo or one that does not parse is `unsafe:<raw>`. Sorted, unique.
 */
export function actionableValues(passJson: unknown, manifest?: unknown): string[] {
  return [...new Set(slotTargets(passJson, manifest).map((s) => s.target))].sort();
}
