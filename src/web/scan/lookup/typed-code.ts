import { groupPrintCode } from '../../../shared/copy/print.ts';
import {
  normalisePrintCode,
  PRINT_CODE_ALPHABET,
  PRINT_CODE_LENGTH,
} from '../../../shared/print-code.ts';

/** Characters a print code can be typed with: the alphabet plus its look-alike aliases. */
const CODE_CHARS = new RegExp(`^[${PRINT_CODE_ALPHABET}BSZGNUY]+$`);

const squeeze = (raw: string) => raw.normalize('NFKC').replace(/[\s-]/g, '');

/**
 * The canonical code for typed text that is exactly 32 code characters (spaces and hyphens ignored) with a
 * good check, `'bad'` when the check fails, else null: the text is not a print code and is handled as before.
 */
export function typedCode(raw: string): { code: string } | 'bad' | null {
  const s = squeeze(raw).toUpperCase();
  if (s.length !== PRINT_CODE_LENGTH || !CODE_CHARS.test(s)) return null;
  const n = normalisePrintCode(s);
  return 'code' in n ? n : 'bad';
}

/** The text without spaces and hyphens when it looks like a print code in progress, else null. */
function entering(raw: string): string | null {
  const s = squeeze(raw);
  if (s.length < 9 || s.length > PRINT_CODE_LENGTH) return null;
  const u = s.toUpperCase();
  return CODE_CHARS.test(u) && /[0-9]/.test(u) && /[A-Z]/.test(u) ? s : null;
}

/** What the field shows: a code in progress in upper-case groups of four, anything else as typed. The kept text is never changed. */
export function shownCode(raw: string): string {
  const s = entering(raw);
  return s ? groupPrintCode(s.toUpperCase()) : raw;
}

/** A grouped code on two rows of four groups, like the card's 4 x 2 block; anything else unchanged. */
export function rowedCode(shown: string): string {
  const groups = shown.split(' ');
  return groups.length > 4 && groups.every((g) => g.length <= 4)
    ? `${groups.slice(0, 4).join(' ')}\n${groups.slice(4).join(' ')}`
    : shown;
}

/** The text of a field the display grouped, after an edit: the separators the display added are dropped. */
export function ungroup(edited: string): string {
  return edited.replace(/[\s-]/g, '');
}

/** The position in `shown` after `count` characters that are not separators. */
export function caretAt(shown: string, count: number): number {
  let seen = 0;
  for (let i = 0; i < shown.length; i++) {
    if (seen === count) return i;
    if (shown.charAt(i) !== ' ' && shown.charAt(i) !== '\n') seen++;
  }
  return shown.length;
}
