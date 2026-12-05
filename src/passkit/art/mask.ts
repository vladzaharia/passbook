import { clamp, ease } from './color.ts';
import type { PhotoLayer } from './schema.ts';

/** Coverage 0..1 of a layer's mask at a pixel centre: its shape, anti-aliased, feathered inward by `fade`. */
export function layerMask(layer: PhotoLayer, s: number): (px: number, py: number) => number {
  const { x, y, w, h } = layer.box;
  const [x0, y0, x1, y1] = [x * s, y * s, (x + w) * s, (y + h) * s];
  const fade = layer.mask.fade ?? {};
  const [ft, fr, fb, fl] = [fade.top ?? 0, fade.right ?? 0, fade.bottom ?? 0, fade.left ?? 0].map(
    (f) => f * s,
  ) as [number, number, number, number];
  if (layer.mask.kind === 'ellipse') {
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    const rx = (x1 - x0) / 2;
    const ry = (y1 - y0) / 2;
    const feather = clamp(Math.max(ft, fr, fb, fl) / Math.min(rx, ry), 0.001, 1);
    return (px, py) =>
      1 - ease((Math.hypot((px - cx) / rx, (py - cy) / ry) - (1 - feather)) / feather);
  }
  const edge = (d: number, f: number) => (f > 0 ? ease(d / f) : clamp(d + 0.5));
  return (px, py) => edge(px - x0, fl) * edge(x1 - px, fr) * edge(py - y0, ft) * edge(y1 - py, fb);
}
