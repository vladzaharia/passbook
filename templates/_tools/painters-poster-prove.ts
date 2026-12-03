// Poster artwork (358x448 pt) for Membership, Credential and Permit. Each keeps its blueprint's
// colours and motif; the top 15% and everything below 0.62 H stay quiet for the header, the name
// and the QR plate (the card darkens the lower half).
import { PALETTE, box, circle, cov, hash, hex, mixRgb, over, seg, smooth } from './math.ts';
import type { Painter } from './png.ts';

const ring = (d: number, r: number) => Math.abs(d - r);
/** Fades a motif in below the header and out above the text. */
const band = (v: number, a = 0.12, b = 0.26, c = 0.6, d = 0.78) => smooth(a, b, v) * (1 - smooth(c, d, v));

// ---------- Membership: midnight ink, teal rings spreading from a lit core, a few satellites ----------
export const membershipArt: Painter = (x, y, W, H, s) => {
  const v = y / H;
  const cx = W * 0.5;
  const cy = H * 0.4;
  const d = Math.hypot(x - cx, y - cy);
  const a = Math.atan2(y - cy, x - cx);
  let c = mixRgb(hex('#070B16'), PALETTE.ink.bg, smooth(0.0, 0.5, v));
  c = mixRgb(c, hex('#0C1F2E'), smooth(0.35, 0.75, v) * 0.7);
  c = over(c, hex('#0F766E'), (1 - smooth(0, 190, d)) ** 2 * 0.55 * band(v, 0.05, 0.2, 0.7, 0.9));
  const k = Math.max(0, Math.round((d - 40) / 22));
  const r = 40 + k * 22;
  const live = hash(k, 3) > 0.35 ? 1 : 0.4;
  const arcOn = Math.sin(a * (2 + (k % 3)) + k * 1.9) > -0.2 ? 1 : 0.25;
  const thick = hash(k, 9) > 0.55 && Math.sin(a * 2 + k) > 0.1 ? 2.2 : 0.7;
  const fade = (1 - smooth(70, 200, d)) * band(v, 0.1, 0.24, 0.62, 0.8);
  c = over(c, PALETTE.ink.label, cov(ring(d, r) - thick / 2, s) * fade * live * arcOn * 0.8);
  for (const kk of [1, 3, 4, 6]) {
    const ang = kk * 1.37 + 0.4;
    const px = cx + Math.cos(ang) * (40 + kk * 22);
    const py = cy + Math.sin(ang) * (40 + kk * 22);
    const glow = (1 - smooth(0, 16, Math.hypot(x - px, y - py))) * 0.5;
    c = over(c, hex('#2DD4BF'), glow * band(py / H, 0.1, 0.22, 0.64, 0.8));
    c = over(c, hex('#E6FFFA'), cov(circle(x, y, px, py, 2.8), s) * band(py / H, 0.1, 0.22, 0.64, 0.8));
  }
  c = over(c, hex('#2DD4BF'), (1 - smooth(0, 44, d)) ** 2 * 0.7);
  c = over(c, hex('#CFFAF3'), cov(circle(x, y, cx, cy, 13), s));
  c = over(c, PALETTE.ink.bg, cov(box(x, y, cx - 2, cy - 3, 5, 1.8, 1.8), s) * cov(circle(x, y, cx, cy, 13), s));
  c = over(c, PALETTE.ink.bg, cov(box(x, y, cx + 2, cy + 3, 5, 1.8, 1.8), s) * cov(circle(x, y, cx, cy, 13), s));
  return [...c, 255];
};

// ---------- Credential: leather, an engraved guilloche rosette with a ribbon seal ----------
export const credentialArt: Painter = (x, y, W, H, s) => {
  const v = y / H;
  const cx = W * 0.5;
  const cy = H * 0.34;
  const d = Math.hypot(x - cx, y - cy);
  const a = Math.atan2(y - cy, x - cx);
  const gold = hex('#EAC48C');
  let c = mixRgb(hex('#2A170B'), hex('#5C3A20'), smooth(0.02, 0.3, v));
  c = mixRgb(c, hex('#70472A'), smooth(0.25, 0.55, v) * 0.7);
  c = mixRgb(c, hex('#2A170B'), smooth(0.6, 0.95, v));
  c = over(c, hex('#8A5A34'), (1 - smooth(0, 150, d)) * 0.4 * band(v, 0.05, 0.2, 0.62, 0.85));
  for (const sign of [-1, 1]) {
    const ribbon = seg(x, y, cx + sign * 8, cy + 84, cx + sign * 30, cy + 150) - 8;
    c = over(c, hex('#B3323A'), cov(ribbon, s) * band(v, 0.1, 0.2, 0.58, 0.66));
    c = over(c, hex('#E36A6F'), cov(ribbon + 6, s) * 0.25 * band(v, 0.1, 0.2, 0.58, 0.66));
  }
  const fade = (1 - smooth(104, 120, d)) * band(v, 0.1, 0.2, 0.6, 0.72);
  for (let k = 0; k < 6; k++) {
    const base = 46 + k * 12;
    const amp = 3.5 + k * 0.5;
    const n = 14;
    const rr = base + amp * Math.cos(n * a + k * 0.45);
    const slope = (amp * n) / base;
    const dist = Math.abs(d - rr) / Math.sqrt(1 + slope * slope * Math.sin(n * a + k * 0.45) ** 2);
    c = over(c, k % 4 === 0 ? hex('#FAF0DE') : gold, cov(dist - 0.45, s) * fade * (k % 4 === 0 ? 0.6 : 0.5));
  }
  c = over(c, hex('#2A170B'), cov(circle(x, y, cx, cy, 40), s) * 0.92);
  c = over(c, gold, cov(Math.abs(circle(x, y, cx, cy, 40)) - 1.3, s));
  c = over(c, gold, cov(Math.abs(circle(x, y, cx, cy, 33)) - 0.7, s) * 0.7);
  const tick = Math.min(seg(x, y, cx - 15, cy + 1, cx - 5, cy + 11), seg(x, y, cx - 5, cy + 11, cx + 16, cy - 12)) - 2.4;
  c = over(c, hex('#FAF0DE'), cov(tick, s));
  return [...c, 255];
};

// ---------- Permit: night car park, a hang-tag over perspective bay lines ----------
export const permitArt: Painter = (x, y, W, H, s) => {
  const v = y / H;
  const vx = W * 0.5;
  const hy = H * 0.52;
  let c = mixRgb(hex('#2A060C'), hex('#7E1422'), smooth(0.05, 0.5, v));
  c = mixRgb(c, hex('#AA1C2C'), smooth(0.38, 0.52, v) * 0.85);
  c = mixRgb(c, hex('#3A0A12'), smooth(0.56, 0.9, v));
  c = over(c, hex('#FF6B7A'), (1 - smooth(0, 120, Math.hypot((x - vx) * 0.5, y - hy))) * 0.5);
  if (y > hy) {
    const lane = band(v, 0.52, 0.54, 0.66, 0.84);
    for (let i = -3; i <= 3; i++) {
      const bottom = vx + (i - 0.5) * W * 0.42;
      const dist = seg(x, y, vx, hy, bottom, H);
      c = over(c, hex('#FFD2D4'), cov(dist - 1.1 * (0.3 + (y - hy) / (H - hy)), s) * lane * 0.8);
    }
    for (let j = 1; j <= 5; j++) {
      const t = (j / 5) ** 1.8;
      const yy = hy + t * (H - hy);
      const half = W * 0.21 * (yy - hy) / (H - hy);
      c = over(c, hex('#FFD2D4'), cov(box(x, y, vx, yy, half, 0.6 + t, 0), s) * lane * 0.55);
    }
  }
  const tagY = H * 0.26;
  c = over(c, hex('#FFD2D4'), cov(seg(x, y, vx, 0, vx, tagY - 36) - 1.1, s) * 0.9);
  const tag = box(x, y, vx, tagY + 6, 36, 52, 12);
  c = over(c, hex('#5C0A14'), cov(tag - 3, s) * 0.45);
  c = over(c, hex('#FFEFF0'), cov(tag, s));
  c = over(c, hex('#AA1C2C'), cov(box(x, y, vx, tagY + 6, 36, 14, 0), s) * cov(tag, s));
  c = over(c, hex('#AA1C2C'), cov(circle(x, y, vx, tagY - 36, 5.5), s));
  c = over(c, hex('#FFEFF0'), cov(circle(x, y, vx, tagY - 36, 2.6), s));
  c = over(c, hex('#AA1C2C'), cov(box(x, y, vx, tagY + 44, 16, 2.4, 1.2), s) * cov(tag, s));
  return [...c, 255];
};
