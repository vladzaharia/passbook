import { foldTypedCode, PRINT_CODE_ALIASES, PRINT_CODE_ALPHABET } from './print-code.ts';

/**
 * The QuadCode: 8 typed characters from the print alphabet, always shown as two groups of four
 * (side by side, or stacked on narrow surfaces), never as one run. The canonical 8-character value
 * (`encodeQuad`, `normaliseQuadCode`) is internal: storage and comparison only, never display.
 */

export const QUAD_ALPHABET = PRINT_CODE_ALPHABET;
export const QUAD_LENGTH = 8;
export const QUAD_GROUP = 4;

export type QuadLayout = 'row' | 'stack';

const BASE = BigInt(QUAD_ALPHABET.length);

/** The first 8 bytes as a big-endian integer, in base 20 over `chars` characters (leading zeros kept). */
export function encodeQuad(bytes: Uint8Array, chars: number = QUAD_LENGTH): string {
  if (bytes.length < 8) throw new RangeError('encodeQuad needs at least 8 bytes.');
  let n = 0n;
  for (const b of bytes.subarray(0, 8)) n = (n << 8n) | BigInt(b);
  n %= BASE ** BigInt(chars);
  let out = '';
  for (let i = 0; i < chars; i++) {
    out = QUAD_ALPHABET.charAt(Number(n % BASE)) + out;
    n /= BASE;
  }
  return out;
}

/** Typed text (any case, spaces, hyphens, dots, look-alikes) to the canonical 8 characters, or null. */
export function normaliseQuadCode(raw: string): string | null {
  const cleaned = foldTypedCode(raw);
  if (cleaned === null) return null;
  let code = '';
  for (const ch of cleaned) {
    const mapped = PRINT_CODE_ALIASES[ch] ?? ch;
    if (QUAD_ALPHABET.indexOf(mapped) < 0) return null;
    code += mapped;
  }
  return code.length === QUAD_LENGTH ? code : null;
}

/** The only display formatter: two groups of four. Callers render them as two elements. Throws on bad input. */
export function groupQuadCode(
  q: string,
  layout: QuadLayout = 'row',
): { groups: [string, string]; layout: QuadLayout } {
  const code = normaliseQuadCode(q);
  if (code === null) throw new Error('Not a QuadCode.');
  return { groups: [code.slice(0, QUAD_GROUP), code.slice(QUAD_GROUP)], layout };
}

/** `XXXX XXXX`, for plain-text sinks only (wallet fields, emails, API). Still two groups. */
export function quadText(q: string): string {
  const { groups } = groupQuadCode(q);
  return `${groups[0]} ${groups[1]}`;
}

/** One entry per character, for reading the code out. */
export function spellQuadCode(q: string): string[] {
  return [...groupQuadCode(q).groups.join('')];
}

/** Letters and digits separately, for two-tone rendering. */
export function quadKinds(q: string): ('letter' | 'digit')[] {
  return [...groupQuadCode(q).groups.join('')].map((c) => (/\d/.test(c) ? 'digit' : 'letter'));
}

/** Fixed demo value for fixtures and goldens. */
export const DEMO_QUAD_CODE = 'H6K3 4V5J';
