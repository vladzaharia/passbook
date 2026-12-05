/** The field part of the view: front-to-back order, display text and links. */
import { BINDING_STYLE_GROUPS } from '../template/pointer.ts';
import type { Json, PassField, PassJson, PassStyle } from '../types.ts';
import type { ViewLinkKind } from './types.ts';
import { VIEW_GROUPS, type ViewField, type ViewGroup, type ViewLink } from './types.ts';

/** The style a pass is read as: a legacy style wins over `posterGeneric`, which pairs with it. */
const STYLE_PRIORITY: readonly PassStyle[] = [
  'eventTicket',
  'boardingPass',
  'storeCard',
  'coupon',
  'generic',
  'posterGeneric',
];

export function styleOf(pass: PassJson): PassStyle {
  return STYLE_PRIORITY.find((s) => typeof pass[s] === 'object' && pass[s] !== null) ?? 'generic';
}

export const fieldPath = (group: ViewGroup, key: string): string => `${group}Fields.${key}`;

export function linkKind(url: string): ViewLinkKind {
  if (/^tel:/iu.test(url)) return 'tel';
  if (/^mailto:/iu.test(url)) return 'mailto';
  if (/^https:\/\//iu.test(url)) return 'web';
  return 'other';
}

/** An attributed value is read through this many characters; a longer one is cut. */
const MAX_ATTRIBUTED_CHARS = 4000;
const SPACE = /\s/u;
const LINE_BREAK = /[\n\r\u2028\u2029]/u;

/** For each position, the first index at or after it where `hit` holds (the length when none). Linear. */
function nextIndex(n: number, hit: (i: number) => boolean): Int32Array {
  const next = new Int32Array(n + 2);
  next[n + 1] = n;
  next[n] = n;
  for (let i = n - 1; i >= 0; i--) next[i] = hit(i) ? i : (next[i + 1] ?? n);
  return next;
}

/** `<a href="url">text</a>` anchors of an attributed value, read in one forward pass. */
function anchorsOf(input: string): { url: string; text: string }[] {
  const s = input.slice(0, MAX_ATTRIBUTED_CHARS);
  const n = s.length;
  const lower = s.replace(/[A-Z]/g, (c) => c.toLowerCase());
  const gt = nextIndex(n, (i) => s[i] === '>');
  const href = nextIndex(n, (i) => lower.startsWith('href', i));
  const close = nextIndex(n, (i) => lower.startsWith('</a>', i));
  const lineBreak = nextIndex(n, (i) => LINE_BREAK.test(s[i] ?? ''));
  const failed = new Uint8Array(n + 1);
  const out: { url: string; text: string }[] = [];
  /** The anchor an `href` at `h` makes, or null when it does not parse. */
  const readAt = (h: number) => {
    let k = h + 4;
    while (k < n && SPACE.test(s[k] ?? '')) k++;
    let ok = s[k] === '=';
    k++;
    while (ok && k < n && SPACE.test(s[k] ?? '')) k++;
    const quote = s[k];
    ok = ok && (quote === '"' || quote === "'");
    const valueStart = k + 1;
    const valueEnd = ok ? s.indexOf(quote as string, valueStart) : -1;
    const afterTag = valueEnd === -1 ? n : (gt[valueEnd + 1] ?? n);
    const textEnd = close[afterTag + 1] ?? n;
    if (
      valueEnd === -1 ||
      (lineBreak[valueStart] ?? n) < valueEnd ||
      afterTag >= n ||
      textEnd >= n ||
      (lineBreak[afterTag + 1] ?? n) < textEnd
    )
      return null;
    return { url: s.slice(valueStart, valueEnd), text: s.slice(afterTag + 1, textEnd), textEnd };
  };
  for (let i = 0; i < n; ) {
    if (!(lower[i] === '<' && lower[i + 1] === 'a' && SPACE.test(s[i + 2] ?? ''))) {
      i++;
      continue;
    }
    const tagEnd = gt[i + 3] ?? n;
    let found: ReturnType<typeof readAt> = null;
    for (let h = href[i + 3] ?? n; h < tagEnd && !found; h = href[h + 1] ?? n) {
      if (failed[h]) continue;
      found = readAt(h);
      if (!found) failed[h] = 1;
    }
    if (!found) {
      i++;
      continue;
    }
    out.push({ url: found.url, text: found.text });
    i = found.textEnd + 4;
  }
  return out;
}

/** `<a href>` links of an attributed value, then the plain value when it is itself a link. */
export function parseLinks(attributed: Json | undefined, text: string): ViewLink[] {
  const out: ViewLink[] = [];
  if (typeof attributed === 'string')
    for (const m of anchorsOf(attributed)) {
      const url = m.url.trim();
      if (url) out.push({ kind: linkKind(url), url, ...(m.text ? { text: m.text.trim() } : {}) });
    }
  const bare = text.trim();
  if (out.length === 0 && /^(?:tel:|mailto:|https:\/\/)\S+$/iu.test(bare))
    out.push({ kind: linkKind(bare), url: bare });
  return out;
}

export function displayText(value: Json | undefined): string {
  if (value === undefined || value === null) return '';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

/** Every field in front-to-back order (header, primary, secondary, auxiliary, additionalInfo, footer, back). */
export function buildFields(pass: PassJson, style: PassStyle): ViewField[] {
  const dicts = [style, ...BINDING_STYLE_GROUPS.styles.filter((s) => s !== style)]
    .map((s) => pass[s] as Record<string, unknown> | undefined)
    .filter((d): d is Record<string, unknown> => typeof d === 'object' && d !== null);
  const seen = new Set<string>();
  const out: ViewField[] = [];
  for (const group of VIEW_GROUPS)
    for (const dict of dicts) {
      const list = dict[`${group}Fields`];
      if (!Array.isArray(list)) continue;
      for (const raw of list as PassField[]) {
        const path = fieldPath(group, raw.key);
        if (seen.has(path)) continue;
        seen.add(path);
        const text = displayText(raw.value);
        out.push({
          group,
          key: raw.key,
          path,
          order: out.length,
          ...(typeof raw.label === 'string' ? { label: raw.label } : {}),
          value: raw.value,
          text,
          links: parseLinks(raw.attributedValue, text),
          ...(typeof raw.dateStyle === 'string' ? { dateStyle: raw.dateStyle } : {}),
          ...(typeof raw.timeStyle === 'string' ? { timeStyle: raw.timeStyle } : {}),
          ...(typeof raw.numberStyle === 'string' ? { numberStyle: raw.numberStyle } : {}),
          ...(typeof raw.currencyCode === 'string' ? { currencyCode: raw.currencyCode } : {}),
          ...(typeof raw.changeMessage === 'string' ? { changeMessage: raw.changeMessage } : {}),
          ...(raw.semantics ? { semantics: raw.semantics } : {}),
        });
      }
    }
  return out;
}
