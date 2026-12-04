/** A ruled pattern that clears text (`motif.clear: 'text'`): its lines are cut into segments around every drawn text item. */
import type { Rect } from './box.ts';
import { ASCENT } from './layout-types.ts';
import type { SceneItem, SceneLine } from './scene.ts';

/** Clear space kept around a text box: above and below its cap and descender extent, and at its ends, in mm. */
export const CLEAR_PAD_Y = 0.6;
export const CLEAR_PAD_X = 1;
/** A segment shorter than this is dropped, so no stub or dash is left between words or columns, in mm. */
export const CLEAR_MIN_SEG = 3.5;
/** Descender depth below the baseline, as a multiple of the size. */
const DESCENT = 0.25;

type Turn = [a: number, b: number, c: number, d: number, e: number, f: number];
const IDENT: Turn = [1, 0, 0, 1, 0, 0];
const apply = (m: Turn, x: number, y: number): [number, number] => [
  m[0] * x + m[2] * y + m[4],
  m[1] * x + m[3] * y + m[5],
];

/** Every text item's bounding box in page mm, a turned group's text by its rotated box. Repeated groups hold none. */
export function textBoxes(items: readonly SceneItem[], m: Turn = IDENT, out: Rect[] = []): Rect[] {
  for (const it of items) {
    if (it.type === 'text') {
      const [x0, x1] = [it.x, it.x + it.width];
      const [y0, y1] = [it.baseline - ASCENT * it.size, it.baseline + DESCENT * it.size];
      const c = [apply(m, x0, y0), apply(m, x1, y0), apply(m, x0, y1), apply(m, x1, y1)];
      const xs = c.map((p) => p[0]);
      const ys = c.map((p) => p[1]);
      const [x, y] = [Math.min(...xs), Math.min(...ys)];
      out.push({ x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y });
    } else if (it.type === 'clip') textBoxes(it.items, m, out);
    else if (it.type === 'group' && !it.repeat) {
      const rad = ((it.rotate ?? 0) * Math.PI) / 180;
      const [c, s] = [Math.cos(rad), Math.sin(rad)];
      const [tx, ty] = apply(m, it.x, it.y);
      const next: Turn = [
        m[0] * c + m[2] * s,
        m[1] * c + m[3] * s,
        -m[0] * s + m[2] * c,
        -m[1] * s + m[3] * c,
        tx,
        ty,
      ];
      textBoxes(it.items, next, out);
    }
  }
  return out;
}

/** The padded box a text box clears. */
export const padded = (r: Rect): Rect => ({
  x: r.x - CLEAR_PAD_X,
  y: r.y - CLEAR_PAD_Y,
  w: r.w + 2 * CLEAR_PAD_X,
  h: r.h + 2 * CLEAR_PAD_Y,
});

/** The parameter range along a line (origin o, unit direction d) inside r, or undefined when it misses. */
function span(o: [number, number], d: [number, number], r: Rect): [number, number] | undefined {
  let [lo, hi] = [-Infinity, Infinity];
  for (const [p, v, a, b] of [
    [o[0], d[0], r.x, r.x + r.w],
    [o[1], d[1], r.y, r.y + r.h],
  ] as const) {
    if (Math.abs(v) < 1e-9) {
      if (p < a || p > b) return undefined;
      continue;
    }
    const [t0, t1] = [(a - p) / v, (b - p) / v];
    lo = Math.max(lo, Math.min(t0, t1));
    hi = Math.min(hi, Math.max(t0, t1));
  }
  return lo < hi ? [lo, hi] : undefined;
}

export interface Ruling {
  /** The slot's rect: lines stop at its edge. */
  box: Rect;
  pitch: number;
  angle: number;
  /** Each line's offset in a pitch row, as a fraction of the tile, and its stroke. */
  lines: { at: number; width: number; color: string }[];
  /** Tile side as a share of the pitch, and the first row's offset. */
  tile: number;
  /** Clearances: the padded text boxes, and the code tile left free as it is. */
  holes: Rect[];
  maxRows: number;
}

/** The ruling as `line` items, each cut into segments around the holes; pieces a cut left under the minimum are dropped. */
export function ruledSegments(g: Ruling): SceneLine[] {
  const { box, pitch, angle } = g;
  const half = Math.hypot(box.w, box.h) / 2;
  const n = Math.min(g.maxRows, Math.ceil((2 * half) / pitch) + 1);
  const [cx, cy] = [box.x + box.w / 2, box.y + box.h / 2];
  const rad = (angle * Math.PI) / 180;
  const d: [number, number] = [Math.cos(rad), Math.sin(rad)];
  const near = g.holes.filter(
    (h) => h.x < box.x + box.w && h.x + h.w > box.x && h.y < box.y + box.h && h.y + h.h > box.y,
  );
  const t = pitch * g.tile;
  const out: SceneLine[] = [];
  for (let r = 0; r < n; r++) {
    for (const l of g.lines) {
      const ly = -half + r * pitch + (pitch - t) / 2 + l.at * t;
      const o: [number, number] = [cx + -half * d[0] - ly * d[1], cy + -half * d[1] + ly * d[0]];
      const inside = span(o, d, box);
      if (!inside) continue;
      const cuts = near
        .map((h) => span(o, d, h))
        .filter((c): c is [number, number] => c !== undefined)
        .sort((a, b) => a[0] - b[0]);
      let from = inside[0];
      const emit = (a: number, b: number) => {
        // The minimum drops the pieces a cut left; a line no text met draws at any length.
        const cut = a > inside[0] || b < inside[1];
        if (b - a <= 0 || (cut && b - a < CLEAR_MIN_SEG)) return;
        out.push({
          type: 'line',
          x1: o[0] + a * d[0],
          y1: o[1] + a * d[1],
          x2: o[0] + b * d[0],
          y2: o[1] + b * d[1],
          color: l.color,
          width: l.width,
        });
      };
      for (const [a, b] of cuts) {
        emit(from, Math.min(a, inside[1]));
        from = Math.max(from, b);
      }
      emit(from, inside[1]);
    }
  }
  return out;
}
