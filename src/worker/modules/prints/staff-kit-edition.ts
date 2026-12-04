/** No look-alikes: no 0/O, 1/I/L, 5/S, B/8 pairs, Q or Z. */
const ALPHABET = '23456789ACDEFGHJKMNPRTUVWXY';

function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object')
    return `{${Object.entries(v as Record<string, unknown>)
      .filter(([, x]) => x !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, x]) => `${JSON.stringify(k)}:${stable(x)}`)
      .join(',')}}`;
  return JSON.stringify(v) ?? 'null';
}

/** The 4-character edition of what a kit prints: the same content always gives the same code (FNV-1a, 32 bit). */
export function editionOf(content: unknown): string {
  let h = 0x811c9dc5;
  for (const ch of stable(content)) {
    h ^= ch.codePointAt(0) ?? 0;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  let out = '';
  for (let i = 0; i < 4; i++) {
    out += ALPHABET[h % ALPHABET.length];
    h = Math.floor(h / ALPHABET.length);
  }
  return out;
}
