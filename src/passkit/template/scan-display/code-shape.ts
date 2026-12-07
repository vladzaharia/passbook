/**
 * Whether text holds a token shaped like a scan code, whoever's code it is. Pure, synchronous,
 * linear in the text.
 *
 * Text is split on every character outside `[A-Za-z2-7]` (punctuation, spaces and the digits
 * 0, 1, 8 and 9 all end a run). A candidate is one of:
 * - a run of exactly 26 characters (25, 27 or a 26-character window of a longer run is not one).
 *   An all upper-case run matches; a lower-case or mixed-case run matches only when it holds at
 *   least one digit 2-7, so words and slugs stay readable;
 * - the grouping the product prints for a code (`shared/redact.ts`): six groups of four and a
 *   2-character tail, joined by one separator throughout (space, hyphen, no-break space, en dash,
 *   underscore or dot), bounded by characters outside the code alphabet, with at least one digit
 *   2-7. `%20` is read as a space first.
 * The rule works on runs and on that grouping only, never on the text with its spaces removed.
 */
const CODE_LENGTH = 26;
const RUN = /[A-Za-z2-7]+/g;
const DIGIT = /[2-7]/;
const UPPER_RUN = /^[A-Z2-7]+$/;
const GROUPED =
  /(?<![A-Za-z2-7])[A-Za-z2-7]{4}([ \-\u00a0\u2013_.])(?:[A-Za-z2-7]{4}\1){5}[A-Za-z2-7]{2}(?![A-Za-z2-7])/;

export function hasScanCodeShape(text: string): boolean {
  if (text.length < CODE_LENGTH) return false;
  for (const [run] of text.matchAll(RUN))
    if (run.length === CODE_LENGTH && (UPPER_RUN.test(run) || DIGIT.test(run))) return true;
  const decoded = text.includes('%') ? text.replace(/%20/g, ' ') : text;
  const grouped = GROUPED.exec(decoded)?.[0];
  return grouped !== undefined && DIGIT.test(grouped);
}
