// Poster artwork for the stay and visit blueprints (358 x 448 pt). Each keeps its card's colours and motif,
// with calm bands at the top (header) and the foot (name, footer, QR plate). Colours are stepped in 4s
// and edges in quarters: smooth gradients do not compress and a pass has a 400 KB budget.
import { box, circle, clamp, cov, hash, hex, mixRgb, over, seg, smooth } from './math.ts';
import type { Painter, Rgb } from './png.ts';

const q4 = (n: number) => Math.min(255, Math.round(n / 4) * 4);
const q = (c: Rgb): Rgb => [q4(c[0]), q4(c[1]), q4(c[2])];
const step = (a: number) => Math.round(a * 4) / 4;
const px = (c: Rgb) => [...q(c), 255] as [number, number, number, number];

// ---------- Monthly pass: cobalt night, a moon waxing through its phases on an orbit of day ticks ----------
export const monthlyArt: Painter = (x, y, W, H, s) => {
  const v = y / H;
  let c = mixRgb(hex('#0A1342'), hex('#1D3ABA'), smooth(0.04, 0.5, v));
  c = mixRgb(c, hex('#0A1342'), smooth(0.7, 0.95, v));
  const cx = W * 0.5;
  const cy = H * 0.5;
  const r = Math.hypot(x - cx, y - cy);
  // Orbit rings.
  for (const [rr, a] of [[96, 0.5], [128, 0.3], [158, 0.18]] as const)
    c = over(c, hex('#CFE0FF'), step(cov(Math.abs(r - rr) - 0.6, s)) * a);
  // 30 day ticks on the outer ring; the first twenty are lit.
  const ang = Math.atan2(y - cy, x - cx);
  const day = Math.round(((ang + Math.PI / 2) / (Math.PI * 2)) * 30 + 30) % 30;
  const da = (day / 30) * Math.PI * 2 - Math.PI / 2;
  const dot = circle(x, y, cx + Math.cos(da) * 158, cy + Math.sin(da) * 158, 3.2);
  c = over(c, hex('#CFE0FF'), step(cov(dot, s)) * (day < 20 ? 0.95 : 0.3));
  // The moon, three quarters lit: a disc with a shadow disc pulled across it.
  const moon = circle(x, y, cx, cy, 62);
  const glow = clamp(1 - Math.max(moon, 0) / 70) ** 2;
  c = over(c, hex('#6F8DFF'), step(glow) * 0.35);
  const lit = Math.max(moon, -circle(x, y, cx - 52, cy - 8, 58));
  c = over(c, hex('#0E1A5E'), step(cov(moon, s)) * 0.9);
  c = over(c, hex('#E8F0FF'), step(cov(lit, s)));
  c = over(c, hex('#C0D2FF'), step(cov(circle(x, y, cx + 22, cy + 18, 9), s)) * step(cov(moon + 1, s)) * 0.7);
  c = over(c, hex('#C0D2FF'), step(cov(circle(x, y, cx + 34, cy - 26, 5), s)) * step(cov(moon + 1, s)) * 0.7);
  // Stars.
  const gx = Math.floor(x / 16);
  const gy = Math.floor(y / 16);
  if (hash(gx + 2, gy + 9) > 0.8 && r > 175)
    c = over(c, hex('#FFFFFF'), step(cov(circle(x, y, gx * 16 + 3 + hash(gx, gy) * 10, gy * 16 + 3 + hash(gy, gx) * 10, 0.7), s)) * 0.8);
  return px(c);
};

// ---------- Day pass: a banded sun over water, sky blue to deep navy ----------
export const dayArt: Painter = (x, y, W, H, s) => {
  const v = y / H;
  let c = mixRgb(hex('#031B33'), hex('#03528E'), smooth(0.04, 0.5, v));
  c = mixRgb(c, hex('#1C86C8'), smooth(0.4, 0.64, v) * 0.7);
  const horizon = H * 0.62;
  const cx = W * 0.5;
  const cy = H * 0.52;
  const R = 92;
  const sun = circle(x, y, cx, cy, R);
  c = over(c, hex('#FFD27A'), step(clamp(1 - Math.max(sun, 0) / 90) ** 2) * 0.4);
  // The sun is cut by bands that thicken toward the horizon.
  const t = clamp((y - (cy - R)) / (horizon - (cy - R)));
  const period = 18;
  const gapW = 2 + t * 9;
  const cut = ((y - (cy - R)) % period) < gapW && t > 0.18 ? 1 : 0;
  const sunMix = mixRgb(hex('#FFF0C2'), hex('#FF9B61'), t);
  c = over(c, sunMix, step(cov(Math.max(sun, y - horizon), s)) * (1 - cut));
  // Water: horizontal glints and a dark foot.
  if (y > horizon) {
    const d = (y - horizon) / (H - horizon);
    c = mixRgb(c, hex('#04345C'), 0.55 + d * 0.3);
    const row = Math.floor((y - horizon) / 7);
    const half = 70 * (1 - d) * hash(row, 3) + 6;
    const glint = (y - horizon) % 7 < 1.6 && Math.abs(x - cx) < half;
    if (glint) c = over(c, hex('#FFD9A0'), 0.55 * (1 - d));
    c = mixRgb(c, hex('#031B33'), smooth(0.78, 0.96, v));
  }
  c = over(c, hex('#BFE4FB'), step(cov(Math.abs(y - horizon) - 0.7, s)) * 0.5);
  return px(c);
};

// ---------- Hotel stay: plum night, a gilded arch doorway opening on rays ----------
export const hotelArt: Painter = (x, y, W, H, s) => {
  const v = y / H;
  let c = mixRgb(hex('#1B0E22'), hex('#3A2040'), smooth(0.04, 0.4, v));
  c = mixRgb(c, hex('#1B0E22'), smooth(0.74, 0.95, v));
  const cx = W * 0.5;
  const baseY = H * 0.78;
  // Rays fanning from the arch's foot.
  const dx = x - cx;
  const dy = y - baseY;
  const a = Math.atan2(dx, -dy);
  if (dy < 0) {
    const ray = Math.abs((((a * 18) / Math.PI) % 1 + 1) % 1 - 0.5);
    c = over(c, hex('#5A3763'), step(clamp((ray - 0.25) * 6)) * 0.5 * smooth(0.12, 0.4, v) * (1 - smooth(0.6, 0.78, v)));
  }
  // Nested arches: each is a rounded top over straight sides.
  const arch = (hw: number, top: number) => {
    const cyArc = top + hw;
    return y < cyArc ? Math.hypot(x - cx, y - cyArc) - hw : Math.max(Math.abs(x - cx) - hw, y - baseY);
  };
  const gold = hex('#EEC478');
  [[118, H * 0.2, 0.95], [96, H * 0.25, 0.6], [74, H * 0.3, 0.4], [52, H * 0.36, 0.25]].forEach(([hw, top, k], i) => {
    const d = arch(hw as number, top as number);
    if (i === 0) {
      c = over(c, hex('#241230'), step(cov(d, s)) * 0.9);
      c = over(c, hex('#F2C978'), step(cov(d, s)) * smooth(0.5, 0.78, v) * 0.5);
    }
    c = over(c, gold, step(cov(Math.abs(d) - (i === 0 ? 1.6 : 0.9), s)) * (k as number));
  });
  // A star above the doorway.
  c = over(c, gold, step(cov(circle(x, y, cx, H * 0.14, 3.4), s)) * 0.9);
  return px(c);
};
