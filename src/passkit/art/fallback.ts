// What a photo layer draws when the pass has no photo: a soft brand glow with a large monogram on it,
// or a head-and-shoulders mark when the name has no A-Z letters. Both are anti-aliased geometry.
import { clamp, ease } from './color.ts';
import { CAP_HEIGHT, layoutLetters } from './glyphs.ts';
import { fillCoverage } from './raster.ts';
import type { PhotoLayer } from './schema.ts';

export interface FallbackField {
  /** Brand glow, 0..1. */
  glow: (px: number, py: number) => number;
  /** Mark coverage, 0..1. */
  mark: (px: number, py: number) => number;
}

function monogram(layer: PhotoLayer, s: number, letters: string) {
  const { x, y, w, h } = layer.box;
  const run = layoutLetters(letters);
  const unit = Math.min((h * 0.5 * s) / CAP_HEIGHT, (w * 0.56 * s) / run.advance);
  const xs = run.contours.flatMap((c) => c.filter((_, i) => i % 2 === 0));
  const left = Math.min(...xs);
  const right = Math.max(...xs);
  const ox = (x + w / 2) * s - ((left + right) / 2) * unit;
  const baseline = (y + h * 0.43) * s + (CAP_HEIGHT * unit) / 2;
  const polys = run.contours.map((c) =>
    c.map((v, i) => (i % 2 === 0 ? ox + v * unit : baseline - v * unit)),
  );
  const gx = Math.floor(ox + left * unit) - 2;
  const gy = Math.floor(baseline - CAP_HEIGHT * unit) - 2;
  const gw = Math.ceil((right - left) * unit) + 6;
  const gh = Math.ceil(CAP_HEIGHT * unit) + 6;
  const cover = fillCoverage(polys, gx, gy, gw, gh);
  return (px: number, py: number) => {
    const i = Math.floor(px) - gx;
    const j = Math.floor(py) - gy;
    return i >= 0 && j >= 0 && i < gw && j < gh ? clamp(cover[j * gw + i] as number) : 0;
  };
}

function silhouette(layer: PhotoLayer, s: number) {
  const { x, y, w, h } = layer.box;
  const cx = (x + w / 2) * s;
  const u = Math.min(w, h) * s;
  const head = { y: (y + h * 0.36) * s, r: u * 0.17 };
  const body = { y: (y + h * 0.9) * s, rx: u * 0.36, ry: u * 0.3 };
  return (px: number, py: number) => {
    const dh = Math.hypot(px - cx, py - head.y) - head.r;
    const db = (Math.hypot((px - cx) / body.rx, (py - body.y) / body.ry) - 1) * body.ry;
    return clamp(0.5 - Math.min(dh, db));
  };
}

export function fallbackField(layer: PhotoLayer, s: number, letters: string): FallbackField {
  const { x, y, w, h } = layer.box;
  const cx = (x + w / 2) * s;
  const cy = (y + h * 0.43) * s;
  const r = Math.max(w * 0.55, h * 0.7) * s;
  return {
    glow: (px, py) => 1 - ease(Math.hypot(px - cx, (py - cy) * 1.15) / r),
    mark: letters ? monogram(layer, s, letters) : silhouette(layer, s),
  };
}
