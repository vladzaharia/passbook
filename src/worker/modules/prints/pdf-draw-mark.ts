import {
  appendBezierCurve,
  setLineWidth,
  setStrokingColor,
  stroke,
  moveTo as toMove,
} from 'pdf-lib';
import { PASSBOOK_MARK as M } from '../../../shared/passbook-mark.ts';
import type { Pen } from './pdf-kit.ts';
import { PT } from './pdf-pen.ts';

/** Width the mark takes at text size `size`, in mm. */
export const markWidth = (size: number): number => size * M.side;

/**
 * The PassBook mark (shared/passbook-mark.ts) as vector strokes in one ink, with its right edge
 * at `right` and its foot `M.drop` of the text size below `baseline`.
 */
export function drawMark(pen: Pen, right: number, baseline: number, size: number, ink: string) {
  const side = markWidth(size);
  const k = side / M.viewBox;
  const x = right - side;
  const y = baseline + size * M.drop - side;
  for (const [x1, y1, x2, y2] of M.passes)
    pen.line(x + x1 * k, y + y1 * k, x + x2 * k, y + y2 * k, ink, M.passWidth * k);
  const p = M.pocket;
  const box = { x: x + p.x * k, y: y + p.y * k, w: p.w * k, h: p.h * k };
  pen.strokeBox(box, ink, M.pocketWidth * k, p.r * k);
  for (const e of M.eyes) {
    const eye = {
      x: x + (e.cx - e.r) * k,
      y: y + (e.cy - e.r) * k,
      w: 2 * e.r * k,
      h: 2 * e.r * k,
    };
    pen.fillBox(eye, ink, e.r * k);
  }
  // The smile's quadratic as the equal cubic: each control point is two thirds of the way to `via`.
  const [a, q, b] = [M.smile.from, M.smile.via, M.smile.to].map(([ux, uy]) => ({
    x: x + (ux ?? 0) * k,
    y: y + (uy ?? 0) * k,
  })) as [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }];
  const ctl = (o: { x: number; y: number }) => [
    pen.px(o.x + ((q.x - o.x) * 2) / 3),
    pen.py(o.y + ((q.y - o.y) * 2) / 3),
  ];
  const [c1x = 0, c1y = 0] = ctl(a);
  const [c2x = 0, c2y = 0] = ctl(b);
  pen.save(
    () =>
      pen.ops(
        toMove(pen.px(a.x), pen.py(a.y)),
        appendBezierCurve(c1x, c1y, c2x, c2y, pen.px(b.x), pen.py(b.y)),
        stroke(),
      ),
    setStrokingColor(pen.color(ink)),
    setLineWidth(M.smile.width * k * PT),
  );
}
