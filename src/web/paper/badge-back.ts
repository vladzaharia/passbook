/**
 * What the photo-led card's back says and how it breaks into lines, measured with the print
 * engine's font metrics so the page and the PDF choose the same words. Pure.
 */

import { ellipsize, fontRuns, textWidth, wrapText } from '../../passkit/print/measure.ts';
import type { BrandMark } from '../../shared/contracts/orgs.ts';
import { passbookCredit } from '../../shared/copy/passbook-credit.ts';
import { PAPER_COPY } from '../../shared/copy/print.ts';
import { PASSBOOK_MARK } from '../../shared/passbook-mark.ts';
import type { BadgeLayout } from './badge-layout.ts';

/** Sizes in mm: the sentence and contact lines, and the footer's print line and credit. */
export const BACK_TEXT = 2.1167;
export const FOOT_TEXT = 1.905;
/** Space between the words and the mark, as a multiple of the credit text's size. */
export const CREDIT_GAP = 0.45;
/** Space between the print line and the credit. */
const FOOT_GAP = 2;

export const regularMm = (text: string, size: number): number =>
  textWidth(fontRuns('regular', text).runs, size);

/** Width of the credit at `size`: "Powered by", the mark and the name, or the mark alone. */
export function creditMm(mark: BrandMark, size: number): number {
  const credit = passbookCredit(mark);
  if (!credit) return 0;
  const words = [credit.text, credit.label ? credit.name : ''].filter(Boolean);
  return (
    PASSBOOK_MARK.side * size +
    words.length * size * CREDIT_GAP +
    words.reduce((n, w) => n + regularMm(w, size), 0)
  );
}

/** The print line from longest to shortest: drop the time, then the year, then keep "Print N" alone. */
export function metaOptions(full: string): string[] {
  const noTime = full.split(',')[0] ?? full;
  const noYear = noTime.replace(/ \d{4}$/, '');
  const bare = full.split(' · ')[0] ?? full;
  return [...new Set([full, noTime, noYear, bare])];
}

/**
 * The footer row `w` mm wide: the whole print line and credit when they fit; else the credit is the
 * mark alone and the line shortens by rule.
 */
export function footPlan(
  full: string,
  mark: BrandMark,
  w: number,
): { meta: string; mark: BrandMark } {
  if (mark === 'none' || regularMm(full, FOOT_TEXT) + FOOT_GAP + creditMm(mark, FOOT_TEXT) <= w)
    return { meta: full, mark };
  const room = w - FOOT_GAP - creditMm('small', FOOT_TEXT);
  const options = metaOptions(full);
  return {
    meta: options.find((m) => regularMm(m, FOOT_TEXT) <= room) ?? (options.at(-1) as string),
    mark: 'small',
  };
}

/** `text` in at most `max` lines `w` mm wide; a fuller text ends its last line with an ellipsis. */
export function capLines(text: string, w: number, max: number): string[] {
  const lines = wrapText('regular', text, BACK_TEXT, w);
  if (lines.length <= max) return lines;
  const rest = lines.slice(max - 1).join(' ');
  return [...lines.slice(0, max - 1), ellipsize('regular', rest, BACK_TEXT, w)];
}

/** The contact items on one line when they fit, else each on its own, all within `max` lines. */
export function helpLines(help: string[], w: number, max: number): string[] {
  const items = help.slice(0, 2);
  if (!items.length) return [];
  const joined = items.join(' · ');
  if (regularMm(joined, BACK_TEXT) <= w) return [joined];
  return items.flatMap((i) => capLines(i, w, 2)).slice(0, max);
}

export interface BackText {
  sentence: string[];
  help: string[];
  meta: string;
  mark: BrandMark;
}

/** The back's text: the one-line rule, the contact lines and the footer, broken for the note box. */
export function backText(
  c: { noun: string; once: boolean; help: string[] },
  full: string,
  mark: BrandMark,
  L: BadgeLayout,
): BackText {
  const [, line] = PAPER_COPY.oneTicket(c.noun, c.once);
  return {
    sentence: capLines(line, L.note.w, L.sentenceLines),
    help: helpLines(c.help, L.note.w, L.helpLines),
    ...footPlan(full, mark, L.note.w),
  };
}
