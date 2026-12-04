// The art compositor: draws the photo layer and the scrim over a poster's base artwork. Integer layout
// and plain arithmetic only (no trig, no randomness), so the same input gives the same bytes anywhere.
import type { Rgba } from '../stamps/png.ts';
import { GLYPH, glyphCells } from './glyphs.ts';
import { type PhotoLayer, POSTER } from './schema.ts';

export const ART_COMPOSITOR_VERSION = 1;

export type Rgb = readonly [number, number, number];
export interface ArtColors {
  foreground: Rgb;
  label: Rgb;
  background: Rgb;
}
export interface ArtInput {
  base: Rgba;
  /** Straight RGBA photo, any size; null draws the fallback. */
  photo: Rgba | null;
  layer: PhotoLayer;
  scrim: boolean;
  colors: ArtColors;
  /** The fallback's letters; empty draws a silhouette. */
  initials: string;
}

const clamp = (v: number, lo = 0, hi = 1) => Math.min(Math.max(v, lo), hi);
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
const WHITE: Rgb = [255, 255, 255];

/** `rgb(r,g,b)` or `#rrggbb`; null when neither. */
export function parseColor(value: unknown): Rgb | null {
  if (typeof value !== 'string') return null;
  const rgb = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/.exec(value);
  if (rgb)
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])].map((n) =>
      Math.min(n, 255),
    ) as unknown as Rgb;
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  return hex
    ? ([0, 2, 4].map((i) =>
        Number.parseInt((hex[1] as string).slice(i, i + 2), 16),
      ) as unknown as Rgb)
    : null;
}

const inkOf = (ink: string | undefined, colors: ArtColors, fallback: keyof ArtColors): Rgb =>
  ink === undefined
    ? colors[fallback]
    : ink in colors
      ? colors[ink as keyof ArtColors]
      : (parseColor(ink) ?? colors[fallback]);

/** Signed distance (negative inside) from the frame's outline, in pixels, for a pixel centre. */
function distance(layer: PhotoLayer, s: number, px: number, py: number): number {
  const { x, y, w, h } = layer.box;
  const cx = (x + w / 2) * s;
  const cy = (y + h / 2) * s;
  const hw = (w / 2) * s;
  const hh = (h / 2) * s;
  const dx = Math.abs(px - cx);
  const dy = py - cy;
  if (layer.mask === 'circle') return Math.hypot(dx, dy) - Math.min(hw, hh);
  if (layer.mask === 'arch') {
    // Straight sides and base, a semicircular crown the width of the frame.
    const crown = cy - hh + hw;
    if (dy < crown - cy) return Math.hypot(dx, py - crown) - hw;
    return Math.max(dx - hw, Math.abs(dy) - hh);
  }
  const r = Math.min((layer.radius ?? 14) * s, hw, hh);
  const qx = dx - hw + r;
  const qy = Math.abs(dy) - hh + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function blend(data: Uint8Array, i: number, c: Rgb, a: number): void {
  if (a <= 0) return;
  for (let k = 0; k < 3; k++)
    data[i + k] = Math.round((data[i + k] as number) * (1 - a) + (c[k] as number) * a);
}

/** Darkens the header and footer text bands so Apple's overlaid text keeps its contrast on any art. */
function drawScrim(img: Rgba, s: number, color: Rgb): void {
  const top = 64 * s;
  const footTop = (POSTER.h - 140) * s;
  for (let y = 0; y < img.height; y++) {
    const t = y < top ? 1 - y / top : y > footTop ? (y - footTop) / (img.height - footTop) : 0;
    const a = (y < top ? 0.55 : 0.8) * t * t * (3 - 2 * t);
    if (a > 0)
      for (let x = 0; x < img.width; x++) blend(img.data, (y * img.width + x) * 4, color, a);
  }
}

/** Bilinear, cover-fit sample of the photo into the frame's box; reads straight RGB. */
function sampler(photo: Rgba, box: PhotoLayer['box'], s: number) {
  const bw = box.w * s;
  const bh = box.h * s;
  const k = Math.max(bw / photo.width, bh / photo.height);
  const ox = (photo.width - bw / k) / 2;
  const oy = (photo.height - bh / k) / 2;
  return (px: number, py: number): Rgb => {
    const u = clamp((px - box.x * s + 0.5) / k + ox - 0.5, 0, photo.width - 1);
    const v = clamp((py - box.y * s + 0.5) / k + oy - 0.5, 0, photo.height - 1);
    const x0 = Math.floor(u);
    const y0 = Math.floor(v);
    const x1 = Math.min(x0 + 1, photo.width - 1);
    const y1 = Math.min(y0 + 1, photo.height - 1);
    const fx = u - x0;
    const fy = v - y0;
    const at = (x: number, y: number, c: number) =>
      photo.data[(y * photo.width + x) * 4 + c] as number;
    const ch = (c: number) =>
      (at(x0, y0, c) * (1 - fx) + at(x1, y0, c) * fx) * (1 - fy) +
      (at(x0, y1, c) * (1 - fx) + at(x1, y1, c) * fx) * fy;
    return [ch(0), ch(1), ch(2)];
  };
}

const luma = (c: Rgb) => (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255;

/** The initials as a soft 0..1 coverage field over the frame's box (letters scaled to fit, then blurred). */
function initialsField(
  layer: PhotoLayer,
  s: number,
  letters: string,
): (px: number, py: number) => number {
  const { x, y, w, h } = layer.box;
  const gap = 1;
  const cols = letters.length * GLYPH.w + (letters.length - 1) * gap;
  const unit = Math.max(1, Math.floor((w * s * 0.56) / cols));
  const left = Math.round((x + w / 2) * s - (cols * unit) / 2);
  const topY = Math.round((y + h / 2) * s - (GLYPH.h * unit) / 2);
  const hit = (px: number, py: number): number => {
    const gy = Math.floor((py - topY) / unit);
    const gx = Math.floor((px - left) / unit);
    if (gy < 0 || gy >= GLYPH.h || gx < 0) return 0;
    const n = Math.floor(gx / (GLYPH.w + gap));
    const col = gx - n * (GLYPH.w + gap);
    const letter = letters[n];
    return letter && col < GLYPH.w ? (glyphCells(letter)[gy * GLYPH.w + col] ?? 0) : 0;
  };
  // Soften the blocks: a separable box blur over the frame's box (cost per pixel stays constant).
  const r = Math.max(1, Math.round(unit / 2));
  const gx = Math.floor(x * s);
  const gy = Math.floor(y * s);
  const gw = Math.ceil(w * s);
  const gh = Math.ceil(h * s);
  const pass = (src: Float32Array, horizontal: boolean): Float32Array => {
    const dst = new Float32Array(src.length);
    const [outer, inner, step] = horizontal ? [gh, gw, 1] : [gw, gh, gw];
    for (let o = 0; o < outer; o++) {
      const row = horizontal ? o * gw : o;
      let sum = 0;
      for (let i = -r; i <= r; i++) if (i >= 0 && i < inner) sum += src[row + i * step] as number;
      for (let i = 0; i < inner; i++) {
        dst[row + i * step] = sum / (2 * r + 1);
        const add = i + r + 1;
        const drop = i - r;
        if (add < inner) sum += src[row + add * step] as number;
        if (drop >= 0) sum -= src[row + drop * step] as number;
      }
    }
    return dst;
  };
  const grid = new Float32Array(gw * gh);
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) grid[j * gw + i] = hit(gx + i, gy + j);
  const soft = pass(pass(grid, true), false);
  return (px, py) => {
    const i = Math.floor(px) - gx;
    const j = Math.floor(py) - gy;
    return i >= 0 && j >= 0 && i < gw && j < gh ? (soft[j * gw + i] as number) : 0;
  };
}

/** A head and shoulders, for a name with no letters in it. */
function silhouetteField(layer: PhotoLayer, s: number): (px: number, py: number) => number {
  const { x, y, w, h } = layer.box;
  const cx = (x + w / 2) * s;
  const head = { y: (y + h * 0.4) * s, r: w * 0.2 * s };
  const body = { y: (y + h * 0.98) * s, rx: w * 0.36 * s, ry: h * 0.3 * s };
  return (px, py) => {
    const dh = Math.hypot(px - cx, py - head.y) - head.r;
    const dbx = (px - cx) / body.rx;
    const dby = (py - body.y) / body.ry;
    const db = (Math.hypot(dbx, dby) - 1) * Math.min(body.rx, body.ry);
    return clamp(0.5 - Math.min(dh, db));
  };
}

export function composeArtwork(input: ArtInput): Rgba {
  const { base, photo, layer, colors } = input;
  const s = base.width / POSTER.w;
  const out: Rgba = { width: base.width, height: base.height, data: new Uint8Array(base.data) };
  if (input.scrim) drawScrim(out, s, colors.background);
  const light = inkOf(layer.ink, colors, 'label');
  const dark = colors.background;
  const levels = layer.levels ?? 12;
  const ring = layer.ring
    ? { c: inkOf(layer.ring.ink, colors, 'label'), w: layer.ring.width * s }
    : null;
  const x0 = Math.max(0, Math.floor(layer.box.x * s - (ring?.w ?? 0) - 2));
  const y0 = Math.max(0, Math.floor(layer.box.y * s - (ring?.w ?? 0) - 2));
  const x1 = Math.min(out.width, Math.ceil((layer.box.x + layer.box.w) * s + (ring?.w ?? 0) + 2));
  const y1 = Math.min(out.height, Math.ceil((layer.box.y + layer.box.h) * s + (ring?.w ?? 0) + 2));
  const sample = photo ? sampler(photo, layer.box, s) : null;
  const letters = input.initials;
  const mark = photo
    ? null
    : letters
      ? initialsField(layer, s, letters)
      : silhouetteField(layer, s);

  // Photo luminance range inside the frame: stretched so a dull or backlit photo still reads.
  let lo = 0;
  let hi = 1;
  if (sample) {
    const hist = new Uint32Array(256);
    let n = 0;
    for (let py = y0; py < y1; py++)
      for (let px = x0; px < x1; px++)
        if (distance(layer, s, px + 0.5, py + 0.5) < -2) {
          hist[Math.round(luma(sample(px, py)) * 255)]++;
          n++;
        }
    let acc = 0;
    for (let i = 0; i < 256; i++) {
      acc += hist[i] as number;
      if (acc <= n * 0.02) lo = i / 255;
      if (acc <= n * 0.98) hi = (i + 1) / 255;
    }
    if (hi - lo < 0.1) [lo, hi] = [0, 1];
  }
  const step = (t: number) => Math.round(clamp(t) * (levels - 1)) / (levels - 1);
  const duo = (t: number): Rgb =>
    t < 0.75 ? mix(dark, light, t / 0.75) : mix(light, mix(light, WHITE, 0.3), (t - 0.75) / 0.25);
  const mono = (t: number): Rgb => mix(dark, colors.foreground, t);

  for (let py = y0; py < y1; py++)
    for (let px = x0; px < x1; px++) {
      const d = distance(layer, s, px + 0.5, py + 0.5);
      const i = (py * out.width + px) * 4;
      if (ring) blend(out.data, i, ring.c, clamp(0.5 - (d - ring.w)));
      const cover = clamp(0.5 - d);
      if (cover <= 0) continue;
      let c: Rgb;
      if (sample) {
        const raw = sample(px, py);
        const t = step((luma(raw) - lo) / (hi - lo));
        c =
          layer.treatment === 'natural'
            ? (raw.map(
                (v) => Math.round((v / 255) * (levels - 1)) * (255 / (levels - 1)),
              ) as unknown as Rgb)
            : layer.treatment === 'mono'
              ? mono(t)
              : duo(t);
      } else {
        const t = (py - layer.box.y * s) / (layer.box.h * s);
        const field = mix(dark, light, 0.12 + 0.2 * clamp(t));
        c = mix(field, mix(light, WHITE, 0.5), clamp((mark?.(px + 0.5, py + 0.5) ?? 0) * 0.9));
      }
      blend(out.data, i, c, cover);
    }
  return out;
}
