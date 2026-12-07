import { EMAIL_TOKENS, THEME_COLOR } from '@/generated/resolved-tokens.ts';
import { contrast, parseColor } from '@/shared/pass-view/color.ts';
import { HEX } from '../orgs/branding.ts';

export type DigitTheme = 'light' | 'dark';
export const DIGIT_THEMES: readonly DigitTheme[] = ['light', 'dark'];
export const DIGIT_DEFAULT: Record<DigitTheme, string> = { light: '#0076C3', dark: '#85C4FF' };
export const DIGIT_MIN_CONTRAST = 4.5;

const ratio = (a: string, b: string) => {
  const x = parseColor(a);
  const y = parseColor(b);
  return x && y ? contrast(x, y) : 21;
};

/** What the digits show on a theme's page: the org colour when it holds 4.5:1, else ink; unset is the default. */
export function digitColourOn(theme: DigitTheme, org: string): { colour: string; faint: boolean } {
  if (!HEX.test(org)) return { colour: DIGIT_DEFAULT[theme], faint: false };
  if (ratio(org, THEME_COLOR[theme]) >= DIGIT_MIN_CONTRAST) return { colour: org, faint: false };
  return { colour: EMAIL_TOKENS[theme].strong, faint: true };
}
