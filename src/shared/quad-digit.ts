import { contrast, parseColor } from './pass-view/color.ts';

/** WCAG AA for body-size text. */
export const QUAD_DIGIT_MIN_CONTRAST = 4.5;

/** The digit colour of a two-tone QuadCode when the org has no brand colour. */
export const QUAD_DIGIT_FALLBACK = 'light-dark(#0076C3, #85C4FF)';

/**
 * The org's brand colour for the digits on one surface: the colour itself when it reads at 4.5:1,
 * else `ink` (the page's own text colour). Null when there is no usable colour: the fallback stays.
 */
export function quadDigitColor(accent: string | null | undefined, surface: string, ink: string) {
  const a = parseColor(accent);
  const s = parseColor(surface);
  if (!a || !s) return null;
  return contrast(a, s) >= QUAD_DIGIT_MIN_CONTRAST ? (accent as string) : ink;
}
