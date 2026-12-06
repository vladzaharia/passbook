import { COLORS } from './pdf-kit.ts';
import { KIT_PRINT_COPY } from './staff-kit-copy.ts';
import type { KitPage } from './staff-kit-model.ts';
import { pt, typeStyle } from './staff-kit-tokens.ts';

/** Where a pass's code sits on a mini pass and how it is drawn: a hatched box, never a real code. */
export const CODE_BOX_MM = 11;

/** The hatched stand-in for a code at (x, y), with its caption below. Returns the height used. */
export function codeBox(
  page: KitPage,
  x: number,
  y: number,
  s = CODE_BOX_MM,
  ink: string = COLORS.ink,
): number {
  const box = [
    [x, y],
    [x + s, y],
    [x + s, y + s],
    [x, y + s],
  ] as [number, number][];
  page.poly(box, {
    fill: COLORS.white,
    hatch: { color: COLORS.ink, gap: pt(3), w: pt(0.5) },
    stroke: COLORS.ink,
    w: pt(0.75),
  });
  const cap = { ...typeStyle('footer'), color: ink };
  page.text(KIT_PRINT_COPY.codePill, x, y + s + pt(1.5), cap, 'center', s);
  return s + pt(1.5) + page.pen.lineHeight(cap);
}
