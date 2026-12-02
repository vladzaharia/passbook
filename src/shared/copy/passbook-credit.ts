import type { BrandMark } from '../contracts/orgs.ts';

/**
 * What one footer level draws: the `text` before the mark (empty at `small`), the PassBook `mark`,
 * and the `name`. `label` says the name is shown after the mark; otherwise it is only the mark's
 * accessible name and the word where a medium cannot draw it.
 */
export interface PassbookCredit {
  text: string;
  mark: boolean;
  name: string;
  label: boolean;
}

/**
 * The PassBook credit at the foot of holder pages, emails and print sheets, by the org's footer choice:
 * `full` "Powered by", the mark and the name, `small` the mark alone, `none` (or no org brand) nothing. The one place these words live.
 */
export function passbookCredit(mark: BrandMark | undefined): PassbookCredit | null {
  if (mark === undefined || mark === 'none') return null;
  return mark === 'small'
    ? { text: '', mark: true, name: 'PassBook', label: false }
    : { text: 'Powered by', mark: true, name: 'PassBook', label: true };
}

/** The credit as one plain string ("Powered by PassBook", or "PassBook"), for media that cannot draw the mark. */
export const creditWords = (credit: PassbookCredit): string =>
  credit.label ? `${credit.text} ${credit.name}` : credit.name;
