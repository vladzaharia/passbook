import { normaliseQuadCode, QUAD_LENGTH } from '../../../shared/quad-code.ts';
import {
  normalisePrintCode,
  PRINT_CODE_ALPHABET,
  PRINT_CODE_LENGTH,
} from '../../../shared/print-code.ts';

/** Characters a print code can be typed with: the alphabet plus its look-alike aliases. */
export const CODE_CHARS = new RegExp(`^[${PRINT_CODE_ALPHABET}BSZGNUY]+$`);

/** Typed text without spaces and hyphens. */
export const squeeze = (raw: string) => raw.normalize('NFKC').replace(/[\s-]/g, '');

/**
 * The canonical code for typed text that is exactly 8 (a QuadCode, folded) or 32 code characters (spaces and hyphens ignored) with a
 * good check, `'bad'` when the check fails, else null: the text is not a print code and is handled as before.
 */
export function typedCode(raw: string): { code: string } | 'bad' | null {
  const s = squeeze(raw).toUpperCase();
  if (s.length === QUAD_LENGTH && CODE_CHARS.test(s)) {
    const quad = normaliseQuadCode(s);
    return quad ? { code: quad } : null;
  }
  if (s.length !== PRINT_CODE_LENGTH || !CODE_CHARS.test(s)) return null;
  const n = normalisePrintCode(s);
  return 'code' in n ? n : 'bad';
}
