/**
 * Normalizing a read (AC 2.2). The server normalizes again; the client only does what keeps data on
 * the device: control characters, size, and links that must never be sent.
 */
import type { TagRead } from '../../../shared/contracts/nfc-tags.ts';
import { isSetupUrl } from './setup-url.ts';
import type { LocalRefusal, RawRead } from './types.ts';

export interface Normalized {
  code?: string;
  tag?: TagRead;
  passId?: string;
  sig: string;
  local?: LocalRefusal;
}

const MAX_BYTES = 1024;
// biome-ignore lint/suspicious/noControlCharactersInRegex: stripping control characters is the point
const CONTROLS = /[\u0000-\u001f\u007f]/g;
// NDEF text is refused, not cleaned, when it has C0, DEL, C1, U+2028 or U+2029 (iOS and Android do the same).
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the point
const NDEF_REFUSED = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const bytes = (text: string) => new TextEncoder().encode(text).length;

function ownLink(code: string, origins: readonly string[]): URL | null {
  if (!/^https?:\/\//i.test(code)) return null;
  try {
    const url = new URL(code);
    return origins.includes(url.origin) ? url : null;
  } catch {
    return null;
  }
}

/** FNV-1a: a short stable key for an NDEF record. It dedupes reads on the device and is never sent. */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
}

/** `t:<uid>` or `t:n<hash of the record>`. The UID is lowercased so both readers agree. */
export function tagSignature(tag: TagRead): string {
  return tag.uid
    ? `t:${tag.uid.toLowerCase()}`
    : `t:n${hash(`${tag.ndef?.type}:${tag.ndef?.value}`)}`;
}

/** `origins` are the origins whose links are ours: `location.origin` and the public base URL. */
export function normalizeRead(raw: RawRead, origins: readonly string[]): Normalized {
  // Document headers are rejected before stripping separators or deriving a dedupe signature.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the record separator identifies AAMVA documents
  if (raw.code && /^\s*@(?:[\s\u001e])*ANSI\s/i.test(raw.code)) {
    return { sig: 'document', local: 'not_found' };
  }
  // The setup code never leaves the read: no tag, code or signature of it is kept.
  if (isSetupUrl(raw.tag?.ndef?.value ?? raw.code ?? ''))
    return { sig: 'setup', local: 'not_found' };
  if (raw.tag) {
    const { ndef, ...rest } = raw.tag;
    const tag: TagRead =
      ndef && NDEF_REFUSED.test(ndef.value) ? { ...rest, incomplete: true } : raw.tag;
    if (!tag.uid && !tag.ndef) return { tag, sig: 't:none', local: 'not_found' };
    return { tag, sig: tagSignature(tag) };
  }
  if (raw.passId !== undefined && raw.code === undefined)
    return { passId: raw.passId, sig: `p:${raw.passId}` };
  const code = (raw.code ?? '').replace(CONTROLS, '').trim();
  const sig = `c:${code}`;
  if (code === '' || bytes(code) > MAX_BYTES) return { code, sig, local: 'not_found' };
  const url = ownLink(code, origins);
  if (url) {
    const add = /^\/[pb]\/[^/]/.test(url.pathname);
    return { code, sig, local: add ? 'add_link' : 'not_found' };
  }
  return { code, sig };
}
