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
