// ID card poster art: graphite with crimson guilloche rosettes (the engraving on a banknote or passport),
// dark at the top and bottom so the white header, name and code keep their contrast. The classic card stays paper white.
import { cov, hex, mixRgb, over, smooth } from './math.ts';
import type { Painter } from './png.ts';

const DEEP = hex('#0C0C0E');
const GRAPHITE = hex('#141416');
const MID = hex('#26262C');
const CRIMSON = hex('#E23A57');
const ROSE = hex('#8C2A3C');
const PITCH = 28;
const step = (a: number) => Math.round(a * 4) / 4;

/** Distance in px to the nearest ring of `f / pitch` crossing an integer. */
function ring(f: number, pitch: number): number {
  const t = (f / pitch) % 1;
  const u = t < 0 ? t + 1 : t;
  return Math.min(u, 1 - u) * pitch;
}

function rosette(x: number, y: number, cx: number, cy: number, lobes: number, depth: number) {
  const dx = x - cx;
  const dy = y - cy;
  const r = Math.hypot(dx, dy);
  const a = Math.atan2(dy, dx);
  return { r, f: r + depth * Math.sin(lobes * a) * smooth(10, 90, r) };
}

export const idCardArt: Painter = (x, y, W, H, s) => {
  const v = y / H;
  let c = mixRgb(DEEP, GRAPHITE, smooth(0.0, 0.3, v));
  c = mixRgb(c, MID, smooth(0.25, 0.62, v) * 0.9);
  // Stepped in 4s: smooth gradients and soft line edges do not compress, and the pass has a 400 KB budget.
  c = [Math.round(c[0] / 4) * 4, Math.round(c[1] / 4) * 4, Math.round(c[2] / 4) * 4];
  const big = rosette(x, y, W * 0.78, H * 0.34, 9, 11);
  c = over(c, CRIMSON, step(cov(ring(big.f, PITCH) - 0.55, s)) * 0.45 * (1 - smooth(60, 230, big.r)));
  const small = rosette(x, y, W * 0.12, H * 0.58, 6, 8);
  c = over(c, ROSE, step(cov(ring(small.f, PITCH) - 0.5, s)) * 0.5 * (1 - smooth(40, 120, small.r)));
  c = over(c, DEEP, Math.round(smooth(0.66, 0.95, v) * 0.92 * 16) / 16);
  c = over(c, DEEP, Math.round((1 - smooth(0.0, 0.14, v)) * 0.55 * 16) / 16);
  return [...c, 255];
};
