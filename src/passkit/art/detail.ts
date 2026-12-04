import type { Rgba } from '../stamps/png.ts';

const DEAD_ZONE = 4;

/**
 * The template's own line art as a signed high-pass of its base artwork (pixel minus its local
 * average), over the pixel rectangle `[x0,x1) x [y0,y1)`. Adding it back over a layer redraws the lines
 * on top of it. Three floats per pixel, row-major within the rectangle.
 */
export function lineDetail(
  base: Rgba,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  radius: number,
): Float32Array {
  const w = x1 - x0;
  const h = y1 - y0;
  const out = new Float32Array(w * h * 3);
  const tmp = new Float32Array(w * h);
  const win = 2 * radius + 1;
  for (let c = 0; c < 3; c++) {
    const at = (x: number, y: number) =>
      base.data[((y0 + y) * base.width + x0 + x) * 4 + c] as number;
    for (let y = 0; y < h; y++) {
      let sum = 0;
      for (let i = -radius; i <= radius; i++) sum += at(Math.min(Math.max(i, 0), w - 1), y);
      for (let x = 0; x < w; x++) {
        tmp[y * w + x] = sum / win;
        sum += at(Math.min(x + radius + 1, w - 1), y) - at(Math.max(x - radius, 0), y);
      }
    }
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let i = -radius; i <= radius; i++)
        sum += tmp[Math.min(Math.max(i, 0), h - 1) * w + x] as number;
      for (let y = 0; y < h; y++) {
        const d = at(x, y) - sum / win;
        // A dead zone drops the faint halo the average leaves around a line: only the line itself returns.
        out[(y * w + x) * 3 + c] = Math.sign(d) * Math.max(Math.abs(d) - DEAD_ZONE, 0);
        sum +=
          (tmp[Math.min(y + radius + 1, h - 1) * w + x] as number) -
          (tmp[Math.max(y - radius, 0) * w + x] as number);
      }
    }
  }
  return out;
}

/**
 * The base artwork under a layer with its line art and its 8-bit gradient steps averaged away: two box
 * passes of `radius` in each direction. Three floats per pixel, row-major within `[x0,x1) x [y0,y1)`.
 * The art's gradients are quantised into visible horizontal bands; showing the base through a photo's
 * glow through this keeps the glow smooth, and `lineDetail` redraws the lines.
 */
export function smoothBase(
  base: Rgba,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  radius: number,
): Float32Array {
  const w = x1 - x0;
  const h = y1 - y0;
  const cur = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      for (let c = 0; c < 3; c++)
        cur[(y * w + x) * 3 + c] = base.data[((y0 + y) * base.width + x0 + x) * 4 + c] as number;
  const line = new Float32Array(Math.max(w, h));
  const blurLine = (n: number, get: (i: number) => number, put: (i: number, v: number) => void) => {
    const win = 2 * radius + 1;
    let sum = 0;
    for (let i = -radius; i <= radius; i++) sum += get(Math.min(Math.max(i, 0), n - 1));
    for (let i = 0; i < n; i++) {
      line[i] = sum / win;
      sum += get(Math.min(i + radius + 1, n - 1)) - get(Math.max(i - radius, 0));
    }
    for (let i = 0; i < n; i++) put(i, line[i] as number);
  };
  for (let pass = 0; pass < 2; pass++)
    for (let c = 0; c < 3; c++) {
      for (let y = 0; y < h; y++)
        blurLine(
          w,
          (x) => cur[(y * w + x) * 3 + c] as number,
          (x, v) => {
            cur[(y * w + x) * 3 + c] = v;
          },
        );
      for (let x = 0; x < w; x++)
        blurLine(
          h,
          (y) => cur[(y * w + x) * 3 + c] as number,
          (y, v) => {
            cur[(y * w + x) * 3 + c] = v;
          },
        );
    }
  return cur;
}
