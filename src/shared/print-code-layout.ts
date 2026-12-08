/** How the printed pass code is arranged: one rule for the engine, the PDF drawers and the web page. */

import { PRINT_CODE_LENGTH } from './print-code.ts';

/** Code 128 set B of the print code: start 11, one symbol of 11 per character, check 11, stop 13 modules. */
export const PRINT_CODE_C128_MODULES = 11 + 11 * PRINT_CODE_LENGTH + 11 + 13;

/** Gap between groups, in character widths (spec 1 to 1.5); never justified. */
export const PRINT_CODE_GAP = 1.25;
/** Advance of a mono character, in em. */
export const MONO_ADVANCE = 0.6;
/** Line pitch of the typed code, in font sizes. */
export const CODE_PITCH = 1.3;
/** Letter-spacing of the typed code, in em. */
export const CODE_TRACKING = 0.04;

/** Groups per row of the QuadCode's two groups: 2 side by side (1x2), 1 stacked (2x1). */
export type CodePerRow = 2 | 1;

/** Side by side when it fits, else stacked. When neither fits, side by side: the check reports it. */
export function pickCodePerRow(fits: (perRow: CodePerRow) => boolean): CodePerRow {
  for (const n of [2, 1] as const) if (fits(n)) return n;
  return 2;
}

/** Width in mm of a row of `perRow` groups at font size `size` mm: characters plus gaps, tracking included. */
export function codeRowMm(perRow: number, size: number, tracking = CODE_TRACKING): number {
  const chars = 4 * perRow + PRINT_CODE_GAP * (perRow - 1);
  return chars * (MONO_ADVANCE + tracking) * size;
}

/** The arrangement for a box of `width` x `height` mm at font size `size` mm; an absent bound is open. */
export function codePerRowIn(o: {
  size: number;
  width?: number;
  height?: number;
  tracking?: number;
}): CodePerRow {
  return pickCodePerRow((n) => {
    const rows = 2 / n;
    const h = ((rows - 1) * CODE_PITCH + 1) * o.size;
    return (
      (o.width === undefined || codeRowMm(n, o.size, o.tracking) <= o.width + 1e-9) &&
      (o.height === undefined || h <= o.height + 1e-9)
    );
  });
}
