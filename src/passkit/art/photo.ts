import type { Rgba } from '../stamps/png.ts';
import { clamp, ease, luma, type Rgb } from './color.ts';
import type { Focus, PhotoLayer } from './schema.ts';

const DEFAULT_ANCHOR = { x: 0.5, y: 0.12 } as const;
/** Without a focus box the head is assumed to be this big, centred on the anchor's x, its top at the anchor's y. */
const DEFAULT_HEAD = { w: 0.5, h: 0.56 } as const;
/** The head fills this share of the layer's height, centred at `HEAD_Y` of it. */
const HEAD_SHARE = 0.42;
const HEAD_Y = 0.42;
/**
 * A photo pixel never spans more than this many poster points (4 device pixels at @3x). A photo that
 * can cover the box within it fills the box edge to edge; a smaller one sits inside it, edges faded.
 */
const MAX_PT_PER_PX = 4 / 3;
/** The photo's own edges fade out over this share of its short side. */
const EDGE_FADE = 0.16;
/** Auto-levels apply at this strength, so a dull or dark snapshot lifts without looking processed. */
const LEVELS_MIX = 0.5;

export interface PhotoView {
  /** The photo at a poster pixel, tone-corrected. */
  sharp: (px: number, py: number) => Rgb;
  /** The same, blurred: what the surroundings recede into. */
  soft: (px: number, py: number) => Rgb;
  /** 1 on the holder's head and shoulders, easing to 0 in the rest of the frame. */
  subject: (px: number, py: number) => number;
  /** 1 inside the photo, easing to 0 at its edges where it is smaller than the layer. */
  edge: (px: number, py: number) => number;
}

/** Three box passes of `radius` per axis (close to a Gaussian) over the RGB of `src`. */
function blurred(src: Rgba, radius: number): Rgba {
  const { width: w, height: h } = src;
  const a = new Float32Array(w * h);
  const b = new Float32Array(w * h);
  const data = new Uint8Array(src.data);
  const win = 2 * radius + 1;
  const pass = (
    from: Float32Array,
    to: Float32Array,
    n: number,
    lines: number,
    line: number,
    step: number,
  ) => {
    for (let l = 0; l < lines; l++) {
      const at = (i: number) => from[l * line + Math.min(Math.max(i, 0), n - 1) * step] as number;
      let sum = 0;
      for (let i = -radius; i <= radius; i++) sum += at(i);
      for (let i = 0; i < n; i++) {
        to[l * line + i * step] = sum / win;
        sum += at(i + radius + 1) - at(i - radius);
      }
    }
  };
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < w * h; i++) a[i] = src.data[i * 4 + c] as number;
    for (let k = 0; k < 3; k++) {
      pass(a, b, w, h, w, 1);
      pass(b, a, h, w, 1, w);
    }
    for (let i = 0; i < w * h; i++) data[i * 4 + c] = Math.round(a[i] as number);
  }
  return { width: w, height: h, data };
}

/** Luma range of the visible crop (1st to 99th percentile). */
function toneRange(photo: Rgba, ox: number, oy: number, vw: number, vh: number): [number, number] {
  const hist = new Uint32Array(256);
  let n = 0;
  const at = (i: number) => photo.data[i] as number;
  for (let y = Math.max(0, Math.floor(oy)); y < Math.min(photo.height, Math.ceil(oy + vh)); y += 2)
    for (
      let x = Math.max(0, Math.floor(ox));
      x < Math.min(photo.width, Math.ceil(ox + vw));
      x += 2
    ) {
      const i = (y * photo.width + x) * 4;
      const bin = Math.round(luma([at(i), at(i + 1), at(i + 2)]) * 255);
      hist[bin] = (hist[bin] as number) + 1;
      n++;
    }
  let lo = 0;
  let hi = 1;
  let acc = 0;
  for (let i = 0; i < 256; i++) {
    acc += hist[i] as number;
    if (acc <= n * 0.01) lo = i / 255;
    if (acc <= n * 0.99) hi = (i + 1) / 255;
  }
  return hi - lo < 0.1 ? [0, 1] : [lo, hi];
}

/** Catmull-Rom weights for the four taps around a sample: crisper than bilinear when enlarged. */
const cubic = (t: number): [number, number, number, number] => {
  const t2 = t * t;
  const t3 = t2 * t;
  return [
    (-t3 + 2 * t2 - t) / 2,
    (3 * t3 - 5 * t2 + 2) / 2,
    (-3 * t3 + 4 * t2 + t) / 2,
    (t3 - t2) / 2,
  ];
};

/** The offset range that keeps the face centred: inside the photo, or the photo inside the box. */
const centred = (v: number, room: number) => clamp(v, Math.min(0, room), Math.max(0, room));

/**
 * Frames the photo in the layer's box with the head scaled and placed upper-middle. The head comes
 * from `focus`; without one it is assumed centred on the layer's anchor. `blur` is the surroundings'
 * blur radius as a share of the photo's short side.
 */
export function photoView(
  photo: Rgba,
  layer: PhotoLayer,
  s: number,
  focus: Focus | null,
  blur: number,
): PhotoView {
  const { box } = layer;
  const bw = box.w * s;
  const bh = box.h * s;
  const W = photo.width;
  const H = photo.height;
  const anchor = layer.anchor ?? DEFAULT_ANCHOR;
  const head = focus ?? { ...DEFAULT_HEAD, x: anchor.x - DEFAULT_HEAD.w / 2, y: anchor.y };
  const cover = Math.max(bw / W, bh / H);
  const most = s * MAX_PT_PER_PX;
  const fill = Math.min((HEAD_SHARE * bh) / (head.h * H), most);
  const k = cover <= most ? Math.max(cover, fill) : fill;
  const fx = (head.x + head.w / 2) * W;
  const fy = (head.y + head.h / 2) * H;
  const ox = centred(fx - bw / 2 / k, W - bw / k);
  const oy = centred(fy - (HEAD_Y * bh) / k, H - bh / k);
  const hw = head.w * W * k;
  const hh = head.h * H * k;
  // The head and shoulders as an ellipse in box pixels.
  const sub = { x: (fx - ox) * k, y: (fy - oy) * k + hh * 0.3, rx: hw * 0.85, ry: hh * 0.85 };
  const feather = Math.min(W, H) * EDGE_FADE;
  const [lo, hi] = toneRange(photo, ox, oy, bw / k, bh / k);
  const gain = 1 / (hi - lo);
  const level = (v: number) => {
    const t = v / 255;
    return 255 * clamp(t + LEVELS_MIX * ((t - lo) * gain - t));
  };
  const sampler =
    (img: Rgba) =>
    (px: number, py: number): Rgb => {
      const u = clamp((px - box.x * s + 0.5) / k + ox - 0.5, 0, W - 1);
      const v = clamp((py - box.y * s + 0.5) / k + oy - 0.5, 0, H - 1);
      const x0 = Math.floor(u);
      const y0 = Math.floor(v);
      const wx = cubic(u - x0);
      const wy = cubic(v - y0);
      const ch = (c: number) => {
        let sum = 0;
        for (let j = 0; j < 4; j++) {
          const row = Math.min(Math.max(y0 + j - 1, 0), H - 1) * W;
          for (let i = 0; i < 4; i++)
            sum +=
              (wy[j] as number) *
              (wx[i] as number) *
              (img.data[(row + Math.min(Math.max(x0 + i - 1, 0), W - 1)) * 4 + c] as number);
        }
        return level(sum);
      };
      return [ch(0), ch(1), ch(2)];
    };
  return {
    sharp: sampler(photo),
    soft: sampler(blurred(photo, Math.max(1, Math.round(Math.min(W, H) * blur)))),
    subject: (px, py) => {
      const d = Math.hypot((px - box.x * s - sub.x) / sub.rx, (py - box.y * s - sub.y) / sub.ry);
      return 1 - ease((d - 0.6) / 0.6);
    },
    edge: (px, py) => {
      const u = (px - box.x * s + 0.5) / k + ox;
      const v = (py - box.y * s + 0.5) / k + oy;
      // Only edges inside the box fade; one cut off by the box is the box mask's job.
      const side = (d: number, cut: boolean) => (cut ? 1 : ease(d / feather));
      return (
        side(u, ox >= 0) *
        side(W - u, ox + bw / k <= W) *
        side(v, oy >= 0) *
        side(H - v, oy + bh / k <= H)
      );
    },
  };
}
