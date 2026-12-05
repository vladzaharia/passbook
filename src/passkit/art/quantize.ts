// Palette quantisation for the composed artwork: an adaptive 256-colour palette (median cut over a
// 15-bit histogram) with damped Floyd-Steinberg dithering, so a photo pass fits Wallet's size budget
// without posterising the photo.
import type { Rgba } from '../stamps/png.ts';

export interface Indexed {
  width: number;
  height: number;
  /** One palette index per pixel, row-major. */
  indices: Uint8Array;
  /** RGB triplets, at most 256. */
  palette: Uint8Array;
}

const BINS = 1 << 15;

const binOf = (r: number, g: number, b: number) => ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);

interface Box {
  bins: number[];
  count: number;
}

/**
 * `damping` is the share of each pixel's error passed on: 1 is full Floyd-Steinberg, 0 none. Less
 * diffusion compresses better but bands smooth gradients.
 */
export function quantize(img: Rgba, damping: number, colours = 256): Indexed {
  const { width, height, data } = img;
  const count = new Float64Array(BINS);
  const sum = new Float64Array(BINS * 3);
  for (let p = 0; p < data.length; p += 4) {
    const bin = binOf(data[p] as number, data[p + 1] as number, data[p + 2] as number);
    count[bin] = (count[bin] as number) + 1;
    for (let c = 0; c < 3; c++)
      sum[bin * 3 + c] = (sum[bin * 3 + c] as number) + (data[p + c] as number);
  }
  const used: number[] = [];
  for (let i = 0; i < BINS; i++) if ((count[i] as number) > 0) used.push(i);
  const chan = (bin: number, c: number) => (bin >> (10 - c * 5)) & 31;
  const boxes: Box[] = [{ bins: used, count: data.length / 4 }];
  // Split the box with the most pixels times its widest channel until the palette is full.
  while (boxes.length < colours) {
    let pick = -1;
    let score = 0;
    let axis = 0;
    for (let b = 0; b < boxes.length; b++) {
      const box = boxes[b] as Box;
      if (box.bins.length < 2) continue;
      for (let c = 0; c < 3; c++) {
        let lo = 31;
        let hi = 0;
        for (const bin of box.bins) {
          const v = chan(bin, c);
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
        const s = (hi - lo) * Math.sqrt(box.count);
        if (s > score) {
          score = s;
          pick = b;
          axis = c;
        }
      }
    }
    if (pick < 0) break;
    const box = boxes[pick] as Box;
    const sorted = [...box.bins].sort((a, b) => chan(a, axis) - chan(b, axis) || a - b);
    let half = 0;
    let at = 0;
    while (
      at < sorted.length - 1 &&
      half + (count[sorted[at] as number] as number) <= box.count / 2
    )
      half += count[sorted[at++] as number] as number;
    const cut = Math.max(1, at);
    const left = sorted.slice(0, cut);
    const right = sorted.slice(cut);
    const weight = (bins: number[]) => bins.reduce((n, bin) => n + (count[bin] as number), 0);
    boxes.splice(
      pick,
      1,
      { bins: left, count: weight(left) },
      { bins: right, count: weight(right) },
    );
  }
  const palette = new Uint8Array(boxes.length * 3);
  boxes.forEach((box, i) => {
    for (let c = 0; c < 3; c++) {
      let s = 0;
      for (const bin of box.bins) s += sum[bin * 3 + c] as number;
      palette[i * 3 + c] = Math.round(s / Math.max(box.count, 1));
    }
  });
  const nearest = new Int16Array(BINS).fill(-1);
  const lookup = (r: number, g: number, b: number) => {
    const bin = binOf(r, g, b);
    let hit = nearest[bin] as number;
    if (hit < 0) {
      const cr = ((bin >> 10) << 3) + 4;
      const cg = (((bin >> 5) & 31) << 3) + 4;
      const cb = ((bin & 31) << 3) + 4;
      let best = Number.POSITIVE_INFINITY;
      for (let i = 0; i < boxes.length; i++) {
        const d =
          ((palette[i * 3] as number) - cr) ** 2 +
          ((palette[i * 3 + 1] as number) - cg) ** 2 +
          ((palette[i * 3 + 2] as number) - cb) ** 2;
        if (d < best) {
          best = d;
          hit = i;
        }
      }
      nearest[bin] = hit;
    }
    return hit;
  };
  const indices = new Uint8Array(width * height);
  let cur = new Float32Array((width + 2) * 3);
  let next = new Float32Array((width + 2) * 3);
  const clamp8 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      const e = (x + 1) * 3;
      const r = clamp8((data[p] as number) + (cur[e] as number));
      const g = clamp8((data[p + 1] as number) + (cur[e + 1] as number));
      const b = clamp8((data[p + 2] as number) + (cur[e + 2] as number));
      const i = lookup(r, g, b);
      indices[y * width + x] = i;
      const err = [
        r - (palette[i * 3] as number),
        g - (palette[i * 3 + 1] as number),
        b - (palette[i * 3 + 2] as number),
      ];
      for (let c = 0; c < 3; c++) {
        const v = (err[c] as number) * damping;
        cur[e + 3 + c] = (cur[e + 3 + c] as number) + (v * 7) / 16;
        next[e - 3 + c] = (next[e - 3 + c] as number) + (v * 3) / 16;
        next[e + c] = (next[e + c] as number) + (v * 5) / 16;
        next[e + 3 + c] = (next[e + 3 + c] as number) + v / 16;
      }
    }
    [cur, next] = [next, cur];
    next.fill(0);
  }
  return { width, height, indices, palette };
}
