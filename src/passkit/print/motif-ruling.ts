/** Whether a motif is a full-width horizontal ruling, the only drawing `clear: 'text'` can cut. */
import type { PrintMotif } from './schema.ts';

const HORIZONTAL = /^M\s*(-?[\d.]+)[\s,]+(-?[\d.]+)\s*H\s*(-?[\d.]+)$/;
const FRAME = 100;

/** Every path is one stroked `M<x0> <y> H<x1>` line that runs from the frame's left edge to its right edge or beyond. */
export function isFullRuling(m: PrintMotif): boolean {
  return m.paths.every((p) => {
    const g = HORIZONTAL.exec(p.d.trim());
    return Boolean(
      g && !p.fill && p.stroke !== undefined && Number(g[1]) <= 0 && Number(g[3]) >= FRAME,
    );
  });
}
