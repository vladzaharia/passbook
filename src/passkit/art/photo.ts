import type { Rgba } from '../stamps/png.ts';
import { clamp, luma, type Rgb } from './color.ts';
import type { PhotoLayer } from './schema.ts';

const DEFAULT_ANCHOR = { x: 0.5, y: 0.18 } as const;

/**
 * Cover-fits the photo into the layer's box, keeping the `anchor` part in frame (the default keeps the
 * top: heads sit high in a portrait), and returns a bilinear sampler plus the tone range of what shows.
 */
function softened(src: Rgba): Rgba {
  const { width: w, height: h } = src;
  const data = new Uint8Array(src.data.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      for (let c = 0; c < 4; c++) {
        let sum = 0;
        let n = 0;
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            const yy = y + dy;
            if (xx >= 0 && yy >= 0 && xx < w && yy < h) {
              sum += src.data[(yy * w + xx) * 4 + c] as number;
              n++;
            }
          }
        data[(y * w + x) * 4 + c] = Math.round(sum / n);
      }
  return { width: w, height: h, data };
}

export function photoSampler(source: Rgba, layer: PhotoLayer, s: number) {
  // A 3x3 average first: grain at 1 px of a 270 px photo would become 4 px specks in a posterized poster.
  const photo = softened(source);
  const { box } = layer;
  const anchor = layer.anchor ?? DEFAULT_ANCHOR;
  const bw = box.w * s;
  const bh = box.h * s;
  const k = Math.max(bw / photo.width, bh / photo.height);
  const viewW = bw / k;
  const viewH = bh / k;
  const ox = (photo.width - viewW) * anchor.x;
  const oy = (photo.height - viewH) * anchor.y;
  const at = (x: number, y: number, c: number) =>
    photo.data[(y * photo.width + x) * 4 + c] as number;
  const sample = (px: number, py: number): Rgb => {
    const u = clamp((px - box.x * s + 0.5) / k + ox - 0.5, 0, photo.width - 1);
    const v = clamp((py - box.y * s + 0.5) / k + oy - 0.5, 0, photo.height - 1);
    const x0 = Math.floor(u);
    const y0 = Math.floor(v);
    const x1 = Math.min(x0 + 1, photo.width - 1);
    const y1 = Math.min(y0 + 1, photo.height - 1);
    const fx = u - x0;
    const fy = v - y0;
    const ch = (c: number) =>
      (at(x0, y0, c) * (1 - fx) + at(x1, y0, c) * fx) * (1 - fy) +
      (at(x0, y1, c) * (1 - fx) + at(x1, y1, c) * fx) * fy;
    return [ch(0), ch(1), ch(2)];
  };
  // Tone range of the visible crop (2nd to 98th percentile), stretched so a dull photo still reads.
  const hist = new Uint32Array(256);
  let n = 0;
  for (let y = Math.max(0, Math.floor(oy)); y < Math.min(photo.height, Math.ceil(oy + viewH)); y++)
    for (
      let x = Math.max(0, Math.floor(ox));
      x < Math.min(photo.width, Math.ceil(ox + viewW));
      x++
    ) {
      hist[Math.round(luma([at(x, y, 0), at(x, y, 1), at(x, y, 2)]) * 255)]++;
      n++;
    }
  let lo = 0;
  let hi = 1;
  let acc = 0;
  for (let i = 0; i < 256; i++) {
    acc += hist[i] as number;
    if (acc <= n * 0.02) lo = i / 255;
    if (acc <= n * 0.98) hi = (i + 1) / 255;
  }
  if (hi - lo < 0.1) [lo, hi] = [0, 1];
  return { sample, lo, hi };
}
