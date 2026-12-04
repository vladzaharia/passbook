// Initials for the no-photo fallback, and the letter outlines they are drawn from. The outlines are
// Rubik Bold flattened at build time (tools/gen-art-glyphs.ts); the Worker rasterises them itself.
import { ART_GLYPH_UPEM, ART_GLYPHS } from '../../generated/art-glyphs.ts';

/** Cap height of the outlines, in font units. */
export const CAP_HEIGHT = 700;

/** Up to two capitals: the first letters of the first and last words. Empty when the name has no A-Z. */
export function initialsOf(name: string): string {
  const words = name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .split(/[^A-Z]+/)
    .filter(Boolean);
  const first = words[0]?.[0] ?? '';
  const last = words.length > 1 ? (words[words.length - 1]?.[0] ?? '') : '';
  return first + last;
}

export interface Outline {
  /** Closed polygons as flat `x y` runs, y up, in font units from the run's own origin. */
  contours: number[][];
  advance: number;
}

/** The run's outlines laid out left to right at the font's natural spacing. */
export function layoutLetters(letters: string): Outline {
  const contours: number[][] = [];
  let pen = 0;
  for (const letter of letters) {
    const [adv, body] = (ART_GLYPHS[letter] ?? '0|').split('|') as [string, string];
    for (const c of body.split(';')) {
      if (!c) continue;
      const pts = c.split(' ').map(Number);
      contours.push(pts.map((v, i) => (i % 2 === 0 ? v + pen : v)));
    }
    pen += Number(adv);
  }
  return { contours, advance: pen };
}

export const GLYPH_UPEM = ART_GLYPH_UPEM;
