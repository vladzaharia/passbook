/** Box geometry in mm: resolves a spec `Box` inside its parent and compares rectangles. */
import type { Box, Len } from './schema-base.ts';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A length in mm: `12`, `"40%"` or `"50%-3"` of `extent`. */
export function lenMm(len: Len, extent: number): number {
  if (typeof len === 'number') return len;
  const m = /^(-?\d+(?:\.\d+)?)%(?:([+-]\d+(?:\.\d+)?))?$/.exec(len);
  if (!m) throw new Error(`Bad length ${len}`);
  return (Number(m[1]) / 100) * extent + Number(m[2] ?? 0);
}

function axis(
  start: Len | undefined,
  end: Len | undefined,
  size: Len | undefined,
  extent: number,
): [number, number] {
  const s = start === undefined ? undefined : lenMm(start, extent);
  const e = end === undefined ? undefined : lenMm(end, extent);
  const n = size === undefined ? undefined : lenMm(size, extent);
  if (s !== undefined && e !== undefined) return [s, extent - s - e];
  if (s !== undefined && n !== undefined) return [s, n];
  if (e !== undefined && n !== undefined) return [extent - e - n, n];
  throw new Error('A box needs two values per axis');
}

/** The box in the parent's mm frame, offset to the parent's origin. */
export function boxRect(box: Box, parent: Rect): Rect {
  const [x, w] = axis(box.l, box.r, box.w, parent.w);
  const [y, h] = axis(box.t, box.b, box.h, parent.h);
  return { x: parent.x + x, y: parent.y + y, w, h };
}

export const overlaps = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Whether `inner` lies inside `outer`, with a little float slack. */
export const inside = (inner: Rect, outer: Rect, eps = 1e-6): boolean =>
  inner.x >= outer.x - eps &&
  inner.y >= outer.y - eps &&
  inner.x + inner.w <= outer.x + outer.w + eps &&
  inner.y + inner.h <= outer.y + outer.h + eps;

/** The gap between two rectangles; 0 when they touch or overlap. */
export function gap(a: Rect, b: Rect): number {
  const dx = Math.max(0, b.x - (a.x + a.w), a.x - (b.x + b.w));
  const dy = Math.max(0, b.y - (a.y + a.h), a.y - (b.y + b.h));
  return Math.hypot(dx, dy);
}

export const inset = (r: Rect, by: number): Rect => ({
  x: r.x + by,
  y: r.y + by,
  w: r.w - 2 * by,
  h: r.h - 2 * by,
});

/** A rectangle of side `w` × `h` centred in `r`. */
export const centred = (r: Rect, w: number, h: number): Rect => ({
  x: r.x + (r.w - w) / 2,
  y: r.y + (r.h - h) / 2,
  w,
  h,
});
