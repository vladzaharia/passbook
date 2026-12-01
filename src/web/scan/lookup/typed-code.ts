import { groupPrintCode } from '../../../shared/copy/print.ts';
import { normalisePrintCode, PRINT_CODE_LENGTH } from '../../../shared/print-code.ts';

const flat = (raw: string) =>
  raw
    .normalize('NFKC')
    .toUpperCase()
    .replace(/[\s\-._]/g, '');

/** A line that is shaped like a print code (current or the retired `P` form), checked or not. */
const printShaped = (s: string) =>
  /^[A-Z0-9]+$/.test(s) && (s.length === PRINT_CODE_LENGTH || /^P[A-Z2-7]{26}$/.test(s));

/** The canonical code, `'bad'` for print-code-shaped input that fails the check, else null (a name, email or other code). */
export function typedCode(raw: string): { code: string } | 'bad' | null {
  if (!printShaped(flat(raw))) return null;
  const n = normalisePrintCode(raw);
  return 'code' in n ? n : 'bad';
}

/** Typed text that could be a print code still being entered: every character is in or aliases the alphabet. */
function entering(raw: string): string | null {
  const s = flat(raw);
  if (s.length < 9 || !(/[A-Z]/.test(s) || s.length >= PRINT_CODE_LENGTH)) return null;
  const n = normalisePrintCode(s);
  return 'error' in n && n.error === 'char' ? null : s;
}

/** The value kept for a field: a code being typed stops at 32 characters. */
export function capCode(raw: string): string {
  const s = entering(raw);
  return s && s.length > PRINT_CODE_LENGTH ? s.slice(0, PRINT_CODE_LENGTH) : raw;
}

/** What the field shows: a code in groups of four. The kept value stays flat. */
export function shownCode(raw: string): string {
  const s = entering(raw);
  return s ? groupPrintCode(s.slice(0, PRINT_CODE_LENGTH)) : raw;
}
