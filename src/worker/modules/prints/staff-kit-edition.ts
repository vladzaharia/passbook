import {
  DECIDER_COPY,
  GUEST_SENTENCES,
  GUIDE_SITUATION_COPY,
  KIT_COPY,
  ROLE_NAME,
  RULE_COPY,
  RULE_READ_LINE,
} from '../../../shared/copy/scan-practice.ts';
import { MODULE_COPY } from '../../../shared/copy/scan-practice-modules.ts';
import { KIT_PRINT_COPY } from './staff-kit-copy.ts';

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

/** The printed words, hashed: a copy change gives every kit a new edition. */
export const COPY_VERSION = editionOf({
  KIT_COPY,
  KIT_PRINT_COPY,
  GUIDE_SITUATION_COPY,
  MODULE_COPY,
  DECIDER_COPY,
  GUEST_SENTENCES,
  RULE_COPY,
  RULE_READ_LINE,
  ROLE_NAME,
});

/**
 * The edition of a Door guide: templates, door settings and hours, the logo, greyscale and the copy
 * version. Never the print date: the same door reprinted another day keeps its code.
 */
export function doorEdition(inputs: {
  body: unknown;
  name: string;
  org: string;
  accent: string | null;
  mark: unknown;
  /** The org logo's content id; absent without one, so editions of logo-less orgs do not change. */
  logo?: string;
  greyscale: boolean;
  size: string;
  cover: string;
  motif: string;
  paper: string;
  /** The session's stored opening hours, not today's slice of them. */
  hours: string | null;
}): string {
  return editionOf({ ...inputs, copy: COPY_VERSION });
}
