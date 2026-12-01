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

/**
 * What the field shows, a pure function of the kept text: a code in progress (no spaces or hyphens) in upper-case
 * groups of four; text with separators as typed, unless it is a complete pasted 32-character code; anything else as typed.
 */
export function shownCode(raw: string): string {
  if (/[\s-]/.test(raw)) {
    const u = squeeze(raw).toUpperCase();
    return u.length === PRINT_CODE_LENGTH && CODE_CHARS.test(u) ? groupPrintCode(u) : raw;
  }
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

const strip = (s: string) => s.replace(/[\s-]/g, '');

/** The index of the k-th character that is not a gap, or the length. */
function domAt(text: string, k: number): number {
  let seen = 0;
  for (let i = 0; i < text.length; i++) {
    if (/[\s-]/.test(text.charAt(i))) continue;
    if (seen === k) return i;
    seen++;
  }
  return text.length;
}

/**
 * The kept text after an edit made in the grouped display. The edit is applied to the kept text by index among
 * the characters that are not gaps, so what was typed before keeps its case and separators, and the new
 * characters go in as typed. `count` is the caret as a number of those characters.
 */
export function editRaw(
  raw: string,
  shown: string,
  dom: string,
  caret: number,
  inputType?: string,
): { raw: string; count: number } {
  const old = strip(shown);
  const now = strip(dom);
  const c = strip(dom.slice(0, caret)).length;
  let p: number;
  let rem: number;
  let ins = '';
  if (now === old) {
    if (inputType === 'deleteContentBackward' && c > 0) [p, rem] = [c - 1, 1];
    else if (inputType === 'deleteContentForward' && c < old.length) [p, rem] = [c, 1];
    else return { raw, count: c };
  } else {
    const after = now.length - c;
    let pre = 0;
    while (pre < old.length && pre < now.length && old[pre] === now[pre]) pre++;
    p = Math.max(0, Math.min(pre, old.length - after, c));
    rem = old.length - after - p;
    ins = c > p ? dom.slice(domAt(dom, p), domAt(dom, c - 1) + 1) : '';
  }
  const at = (k: number) => domAt(raw, k);
  return { raw: raw.slice(0, at(p)) + ins + raw.slice(at(p + rem)), count: p + ins.length };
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
