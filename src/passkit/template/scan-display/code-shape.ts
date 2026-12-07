/**
 * Whether text holds a token shaped like a scan code, whoever's code it is. Pure, synchronous.
 *
 * A candidate is one of:
 * - a maximal run of `[A-Za-z0-9]` that is exactly 26 characters, every one in the code alphabet
 *   `[A-Z2-7]` once upper-cased (a 25- or 27-character run, or a 26-character window inside a
 *   longer run, is not a candidate);
 * - the grouping the product prints for a code (`shared/redact.ts`): six groups of four and a
 *   2-character tail, joined by one separator throughout (a space or a hyphen), with
 *   non-alphanumeric characters on both sides.
 * The rule works on runs and on that grouping only, never on the text with its spaces removed.
 */
const CODE_LENGTH = 26;
const RUN = /[A-Za-z0-9]+/g;
const CODE_RUN = /^[A-Za-z2-7]+$/;
const GROUPED =
  /(?<![A-Za-z0-9])[A-Za-z2-7]{4}([ -])(?:[A-Za-z2-7]{4}\1){5}[A-Za-z2-7]{2}(?![A-Za-z0-9])/;

export function hasScanCodeShape(text: string): boolean {
  if (text.length < CODE_LENGTH) return false;
  for (const [run] of text.matchAll(RUN))
    if (run.length === CODE_LENGTH && CODE_RUN.test(run)) return true;
  return GROUPED.test(text);
}
