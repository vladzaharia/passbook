// Poster ID card: graphite olive, citron guilloche rosettes (the engraving on a banknote or passport),
// dark at the top and bottom so the header, the name and the code keep their contrast.
import { box, circle, cov, ellipse, hex, mixRgb, over, smooth } from './math.ts';
import type { Painter } from './png.ts';

export const POSTER_ID = { bg: hex('#1C2310'), fg: hex('#FFFFFF'), label: hex('#D6F263') };
const DEEP = hex('#0F1408');
const CITRON = hex('#D6F263');
const MOSS = hex('#7E9A2B');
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

export const posterIdArt: Painter = (x, y, W, H, s) => {
  const v = y / H;
  let c = mixRgb(DEEP, POSTER_ID.bg, smooth(0.0, 0.3, v));
  c = mixRgb(c, hex('#33451A'), smooth(0.25, 0.62, v) * 0.9);
  // Stepped in 4s: smooth gradients and soft line edges do not compress, and the pass has a 400 KB budget.
  c = [Math.round(c[0] / 4) * 4, Math.round(c[1] / 4) * 4, Math.round(c[2] / 4) * 4];
  const big = rosette(x, y, W * 0.78, H * 0.34, 9, 11);
  c = over(c, CITRON, step(cov(ring(big.f, PITCH) - 0.55, s)) * 0.5 * (1 - smooth(60, 230, big.r)));
  const small = rosette(x, y, W * 0.12, H * 0.58, 6, 8);
  c = over(c, MOSS, step(cov(ring(small.f, PITCH) - 0.5, s)) * 0.45 * (1 - smooth(40, 120, small.r)));
  c = over(c, DEEP, Math.round(smooth(0.66, 0.95, v) * 0.92 * 16) / 16);
  c = over(c, DEEP, Math.round((1 - smooth(0.0, 0.14, v)) * 0.55 * 16) / 16);
  return [...c, 255];
};

const tile = (x: number, y: number, W: number, H: number, s: number) =>
  cov(box(x, y, W / 2, H / 2, W / 2, H / 2, 14), s);

/** The placeholder portrait, on the fallback and in the Google hero: head and shoulders on citron. */
export const posterIdThumb: Painter = (x, y, W, H, s) => {
  let c = mixRgb(hex('#34461B'), POSTER_ID.bg, y / H);
  c = over(c, hex('#4A6322'), cov(circle(x, y, W * 0.5, H * 0.46, W * 0.46), s) * 0.7);
  const ink = hex('#E7F7A8');
  c = over(c, ink, cov(circle(x, y, W / 2, H * 0.36, W * 0.17), s));
  c = over(c, ink, cov(ellipse(x, y, W / 2, H * 0.86, W * 0.34, H * 0.3), s) * cov(H * 0.55 - y, s));
  c = over(c, CITRON, cov(H * 0.95 - y, s));
  return [...c, Math.round(tile(x, y, W, H, s) * 255)];
};
