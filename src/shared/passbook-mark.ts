/**
 * The PassBook mark in one ink, for the print engines and the paper ticket: the web `BrandMark`
 * (src/web/ui/layout/brand-mark.tsx) with its three tilted passes flattened to their centre lines
 * (the web's are +/-18 degree rectangles cut at the pocket's top) and its eyes, pocket and smile as
 * drawn there. The web and email marks keep their own multi-colour art. Units are the 20 x 20
 * viewBox; strokes have butt caps; the eyes are filled, everything else is stroked.
 */
export const PASSBOOK_MARK = {
  viewBox: 20,
  /** Centre lines of the three passes, as x1, y1, x2, y2. */
  passes: [
    [3.4, 1.9, 5.1, 7],
    [10, 1.5, 10, 7],
    [16.6, 1.9, 14.9, 7],
  ],
  passWidth: 1.4,
  pocket: { x: 1, y: 7, w: 18, h: 12, r: 3.5 },
  pocketWidth: 2,
  eyes: [
    { cx: 7, cy: 12.5, r: 1.5 },
    { cx: 13, cy: 12.5, r: 1.5 },
  ],
  /** A quadratic curve: from, control, to. */
  smile: { from: [8, 15.25], via: [10, 16.75], to: [12, 15.25], width: 1.5 },
  /** Where the ink starts, from the top edge (the pass tops, butt caps). */
  inkTop: 1.5,
  /**
   * On a line of type at size `s`: the mark is `side * s` square, its foot `drop * s` below the
   * baseline (the face lines up with the type's middle), so its ink rises about 1.1 * s above the
   * baseline: the line of type above is never touched.
   */
  side: 1.32,
  drop: 0.12,
} as const;
