import { ConnectorError } from '../types.ts';

const PREFIX = 'r2.';
/** One limit for a cursor value or a stored next URL, checked on the way in and on the way out. */
export const MAX_VALUE_CHARS = 4000;
export const MAX_CURSOR_CHARS = 8192;

/**
 * Where the listing stands. `c` a cursor value, `u` the next URL (path and query), `n` a page or offset,
 * `k` pages this run, `s` the first and last record of the page just read (a repeated page ends the listing).
 */
export interface PageState {
  c?: string;
  u?: string;
  n?: number;
  k?: number;
  s?: string;
}

/** A removal's ref is at most 200 characters, which is 267 once encoded. */
export const MAX_GONE_CHARS = 280;

/**
 * `p` page state (null: start at page one), `h` high-water mark, `m` highest seen this run, `w` wait until (ms).
 * Snapshot passes: `f` start of this pass, `g` start of the previous complete pass, `t` records listed in this
 * pass, `x` the removals phase: the last ref emitted, base64url, empty at its start, `z` 1 while removals are
 * paused until the connection is edited, `r` a digest of the id of the sync run that finished the listing (removals
 * continue only inside it).
 */
export interface CursorState {
  p: PageState | null;
  h?: number;
  m?: number;
  w?: number;
  f?: number;
  g?: number;
  t?: number;
  x?: string;
  z?: number;
  r?: string;
}

const NUMBERS = ['h', 'm', 'w', 'f', 'g', 't', 'z'] as const;

export function b64urlEncode(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function b64urlDecode(text: string): string {
  const std = text.replaceAll('-', '+').replaceAll('_', '/');
  const bytes = Uint8Array.from(atob(std), (c) => c.charCodeAt(0));
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes);
}

const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;
const text = (v: unknown): string | undefined =>
  typeof v === 'string' && v.length <= MAX_VALUE_CHARS ? v : undefined;

export function pageOf(raw: unknown): PageState | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const page: PageState = {};
  const c = text(o.c);
  const u = text(o.u);
  if (c !== undefined) page.c = c;
  if (u !== undefined) page.u = u;
  if (num(o.n) !== undefined) page.n = num(o.n) as number;
  if (num(o.k) !== undefined) page.k = num(o.k) as number;
  const sig = typeof o.s === 'string' && o.s.length <= 41 ? o.s : undefined;
  if (sig !== undefined) page.s = sig;
  return page;
}

/**
 * Reads a stored cursor. One that does not start with `r2.` is a v1 feed cursor: the raw value the API
 * gave. A damaged `r2.` cursor starts the listing over, which only repeats work the core already dedupes.
 */
export function decodeCursor(raw: string | null): { state: CursorState; damaged: boolean } {
  if (!raw) return { state: { p: null }, damaged: false };
  if (!raw.startsWith(PREFIX)) return { state: { p: { c: raw } }, damaged: false };
  try {
    const o = JSON.parse(b64urlDecode(raw.slice(PREFIX.length))) as Record<string, unknown>;
    const state: CursorState = { p: pageOf(o.p) };
    for (const key of NUMBERS) {
      const v = num(o[key]);
      if (v !== undefined) state[key] = v;
    }
    if (typeof o.x === 'string' && o.x.length <= MAX_GONE_CHARS) state.x = o.x;
    if (typeof o.r === 'string' && /^[0-9a-f]{32}$/.test(o.r)) state.r = o.r;
    return { state, damaged: false };
  } catch {
    return { state: { p: null }, damaged: true };
  }
}

const tooLong = () =>
  new ConnectorError('INVALID_PAYLOAD', { permanent: true, reason: 'CURSOR_TOO_LONG' });

/** A cursor too long to keep is a permanent, named error, raised before the page is applied. */
export function encodeCursor(state: CursorState): string {
  if ((state.p?.c?.length ?? 0) > MAX_VALUE_CHARS || (state.p?.u?.length ?? 0) > MAX_VALUE_CHARS) {
    throw tooLong();
  }
  const body: Record<string, unknown> = { p: state.p };
  for (const key of NUMBERS) if (state[key] !== undefined) body[key] = state[key];
  if (state.x !== undefined) {
    if (state.x.length > MAX_GONE_CHARS) throw tooLong();
    body.x = state.x;
  }
  if (state.r !== undefined) body.r = state.r;
  const out = `${PREFIX}${b64urlEncode(JSON.stringify(body))}`;
  if (out.length > MAX_CURSOR_CHARS) throw tooLong();
  return out;
}

/** What the cursor keeps of a run id: 32 hex characters, whatever the id's length or characters. */
export async function runDigest(runId: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(runId));
  return [...new Uint8Array(bytes).subarray(0, 16)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
