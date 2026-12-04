// Poster scene for the Timed ticket: a moss night, three gallery arches and a sundial of twelve slot
// ticks with one lit. Sibling of the Event (beams) and Multi-day (wristbands) scenes: same night-to-glow
// gradient, a lit motif in the lower half and a dark foot, kept clear of the text and code areas.
import { box, circle, clamp, cov, hex, mixRgb, over, seg, smooth } from './math.ts';
import type { Painter, Rgb } from './png.ts';

const MOSS = hex('#264624');
const CREAM = hex('#FFF8E7');
const LIME = hex('#C4E27C');

function timedScene(x: number, y: number, W: number, H: number, s: number, motif: boolean): Rgb {
  const v = y / H;
  let c = mixRgb(hex('#0B1A0B'), MOSS, smooth(0.1, 0.5, v));
  c = mixRgb(c, hex('#3F7A3A'), smooth(0.5, 0.86, v) * 0.85);
  const glow = clamp(1 - Math.hypot((x / W - 0.5) * 1.5, (v - 0.8) * 3));
  c = over(c, hex('#9DBA66'), glow ** 1.7 * 0.5);
  if (motif) {
    const cx = W * 0.5;
    const base = H * 0.9;
    // Three arches, the middle one tallest, each a box topped by a half circle.
    for (const [dx, hw, h, a] of [[-W * 0.3, W * 0.11, H * 0.2, 0.55], [W * 0.3, W * 0.11, H * 0.2, 0.55], [0, W * 0.17, H * 0.3, 1]] as const) {
      const top = base - h;
      const d = Math.min(box(x, y, cx + dx, (top + base) / 2 + hw / 2, hw, (base - top) / 2 - hw / 2, 0), circle(x, y, cx + dx, top + hw / 2 * 0 + hw, hw));
      c = over(c, hex('#0E220D'), cov(d, s) * 0.85 * a);
      c = over(c, CREAM, cov(Math.abs(d + 5) - 1.1, s) * 0.45 * a);
    }
    // Sundial: twelve ticks on an arc inside the middle arch, one lit with its hand.
    const sy = base - H * 0.14;
    const r = W * 0.1;
    for (let i = 0; i < 12; i++) {
      const a = Math.PI * (1 + i / 11);
      const lit = i === 4;
      c = over(c, lit ? LIME : hex('#9DBA66'), cov(circle(x, y, cx + Math.cos(a) * r, sy + Math.sin(a) * r, lit ? 4.4 : 2.4), s));
      if (lit) c = over(c, LIME, cov(seg(x, y, cx, sy, cx + Math.cos(a) * r * 0.78, sy + Math.sin(a) * r * 0.78) - 1.6, s));
    }
    c = over(c, LIME, cov(circle(x, y, cx, sy, 4), s));
  }
  c = over(c, hex('#0B1A0B'), cov(-(y - H * (0.93 + 0.01 * Math.sin((x / W) * 23))), s));
  return c;
}
export const timedArt: Painter = (x, y, W, H, s) => [...timedScene(x, y, W, H, s, true), 255];
export const timedBackground: Painter = (x, y, W, H, s) => [...timedScene(x, y, W, H, s, false), 255];
export const timedThumb: Painter = (x, y, W, H, s) => {
  const tile = cov(box(x, y, W / 2, H / 2, W / 2, H / 2, 14), s);
  let c = mixRgb(hex('#0B1A0B'), hex('#3F7A3A'), (y / H) ** 1.2);
  const arch = Math.min(box(x, y, W / 2, H * 0.68, W * 0.2, H * 0.22, 0), circle(x, y, W / 2, H * 0.46, W * 0.2));
  c = over(c, hex('#0E220D'), cov(arch, s));
  c = over(c, CREAM, cov(Math.abs(arch + 3) - 0.9, s) * 0.5);
  c = over(c, LIME, cov(circle(x, y, W / 2, H * 0.6, W * 0.06), s));
  return [...c, Math.round(tile * 255)];
};
