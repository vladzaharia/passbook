import type { BrandMark } from '../contracts/orgs.ts';

/** What one footer level draws: `text` (empty when none), whether the PassBook `mark` is drawn, and the `name` that is its accessible name and the word where a medium cannot draw it. */
export interface PassbookCredit {
  text: string;
  mark: boolean;
  name: string;
}

/**
 * The PassBook credit at the foot of holder pages, emails and print sheets, by the org's footer choice:
 * `full` a plain text line, `small` the mark alone, `none` (or no org brand) nothing. The one place these words live.
 */
export function passbookCredit(mark: BrandMark | undefined): PassbookCredit | null {
  if (mark === undefined || mark === 'none') return null;
  return mark === 'small'
    ? { text: '', mark: true, name: 'PassBook' }
    : { text: 'Powered by PassBook', mark: false, name: 'PassBook' };
}

/** The credit as one plain string: the line, or the word where the mark cannot be drawn. */
export const creditWords = (credit: PassbookCredit): string => credit.text || credit.name;
