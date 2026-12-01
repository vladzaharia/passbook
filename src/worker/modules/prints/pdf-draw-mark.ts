import type { Pen } from './pdf-kit.ts';

/** The mark's side as a multiple of the credit text's size: a little taller than a line of type. */
const SIDE = 1.6;

/** How far below the baseline the pocket's foot sits, as a multiple of the text size. */
export const DROP = 0.12;

/** Width the mark takes at text size `size`, in mm. */
export const markWidth = (size: number): number => size * SIDE;

/**
 * The PassBook mark (web/ui/layout/brand-mark.tsx) as vector strokes in one ink: three passes
 * peeking out of a pocket with a face. Its right edge is at `right`, its foot on `baseline`.
 */
export function drawMark(pen: Pen, right: number, baseline: number, size: number, ink: string) {
  const side = markWidth(size);
  const k = side / 20;
  const x = right - side;
  // The face, not the passes, sits on the type's middle: the pocket's foot drops a little below the baseline.
  const y = baseline - side + k + size * DROP;
  const w = 2 * k;
  for (const px of [5.5, 10, 14.5])
    pen.line(x + px * k, y + 1.5 * k, x + px * k, y + 7 * k, ink, w * 0.7);
  pen.strokeBox({ x: x + k, y: y + 7 * k, w: 18 * k, h: 12 * k }, ink, w, 3.5 * k);
  for (const ex of [7, 13])
    pen.fillBox({ x: x + (ex - 1.5) * k, y: y + 11 * k, w: 3 * k, h: 3 * k }, ink, 1.5 * k);
  pen.halfDisc(x + 10 * k, y + 14.6 * k, 2 * k, 'below', ink, ink, 0.1);
}
