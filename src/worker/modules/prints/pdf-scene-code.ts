import {
  beginMarkedContent,
  closePath,
  endMarkedContent,
  fill,
  lineTo,
  moveTo,
  PDFOperator,
  PDFOperatorNames,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  setFillingColor,
} from 'pdf-lib';
import { isBarDrawing, type SceneCode } from '../../../passkit/print/scene.ts';
import { CODE_TAG } from './pdf-code.ts';
import type { Pen } from './pdf-kit.ts';

/** The card printer's grid: 1/300 inch, in mm. */
export const GRID_MM = 25.4 / 300;
const NUMBER_PAIR = /(-?[\d.]+)[ ,](-?[\d.]+)/g;
const BAR = /M(-?[\d.]+) (-?[\d.]+)L(-?[\d.]+) (-?[\d.]+)/g;

/** The part of a print drawing the pen needs: the symbol's viewBox and its filled or stroked paths. */
export interface SceneDrawing {
  viewBox: string;
  paths: { d: string; strokeWidth?: string; fillRule?: string }[];
}

export const snap = (mm: number): number => Math.round(mm / GRID_MM) * GRID_MM;

/**
 * Draws a code as a white box and black vector fills in exactly `#000000`. The origin and every
 * module edge land on the 1/300 inch grid, so a module is a whole number of printer dots.
 */
export function drawSceneCode(pen: Pen, item: SceneCode<SceneDrawing>): void {
  const { drawing: d } = item;
  const [vx = 0, vy = 0, vw = 1, vh = 1] = d.viewBox.split(' ').map(Number);
  const ox = snap(item.x);
  const oy = snap(item.y);
  // mm per drawing unit: the symbol's viewBox spans the box, so a module is whatever number of units the
  // encoder used (4 for a QR, 2 for a Code 128 bar). Code 128 bars stretch to the box in y.
  const mod = item.w / vw;
  const square = !isBarDrawing(d);
  const u = (v: number) => ox + (v - vx) * mod;
  const w = (v: number) => (square ? oy + (v - vy) * mod : snap(oy + ((v - vy) / vh) * item.h));
  const at = (a: number, b: number): [number, number] => [pen.px(u(a)), pen.py(w(b))];
  const shapes: PDFOperator[] = [];
  for (const path of d.paths) {
    if (path.strokeWidth) {
      // Code 128: each bar is a vertical stroke.
      const half = Number(path.strokeWidth) / 2;
      for (const m of path.d.matchAll(BAR)) {
        const [x0, y0] = at(Number(m[1]) - half, Number(m[2]));
        const [x1, y1] = at(Number(m[3]) + half, Number(m[4]));
        shapes.push(rectangle(x0, Math.min(y0, y1), x1 - x0, Math.abs(y1 - y0)));
      }
      shapes.push(fill());
      continue;
    }
    for (const part of path.d.split('Z')) {
      const points = [...part.matchAll(NUMBER_PAIR)].map(
        (m) => at(Number(m[1]), Number(m[2])) as [number, number],
      );
      const [first, ...rest] = points;
      if (!first || rest.length < 2) continue;
      shapes.push(moveTo(...first), ...rest.map((p) => lineTo(...p)), closePath());
    }
    shapes.push(
      PDFOperator.of(path.fillRule ? PDFOperatorNames.FillEvenOdd : PDFOperatorNames.FillNonZero),
    );
  }
  const [x1, y1] = [snap(ox + item.w), snap(oy + item.h)];
  if (!item.clear) pen.fillBox({ x: ox, y: oy, w: x1 - ox, h: y1 - oy }, '#FFFFFF');
  pen.ops(
    beginMarkedContent(CODE_TAG),
    pushGraphicsState(),
    setFillingColor(pen.color('#000000')),
    ...shapes,
    popGraphicsState(),
    endMarkedContent(),
  );
}
