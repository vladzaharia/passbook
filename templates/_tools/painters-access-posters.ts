// Poster artwork (358x448) for the access group. Top and foot stay calm so the logo, header and name read.
import { box, circle, clamp, cov, ellipse, hash, hex, mixRgb, over, rot, seg, smooth } from './math.ts';
import { FOIL_GOLD, FOIL_TEAL, FOIL_VIOLET } from './math.ts';
import type { Painter, Rgb } from './png.ts';

const TAU = Math.PI * 2;

// ---------- Access card: three nested door arches (teal, violet, gold) whose crowns clear the plate ----------
function arch(x: number, y: number, cx: number, top: number, hw: number, base: number): number {
  const cyArc = top + hw;
  return y < cyArc ? Math.hypot(x - cx, y - cyArc) - hw : Math.max(Math.abs(x - cx) - hw, y - base);
}
export const accessPoster: Painter = (x, y, W, H, s) => {
  const v = y / H;
  let c = mixRgb(hex('#0B1245'), hex('#1D3ABA'), smooth(0.04, 0.5, v));
  c = mixRgb(c, hex('#0B1245'), smooth(0.74, 0.95, v));
  const cx = W * 0.5;
  c = over(c, hex('#4F6BE8'), clamp(1 - Math.hypot(x - cx, y - H * 0.2) / (W * 0.6)) ** 2 * 0.4);
  const base = H * 0.74;
  const rings: [number, number, Rgb][] = [
    [W * 0.42, H * 0.12, FOIL_TEAL],
    [W * 0.32, H * 0.17, FOIL_VIOLET],
    [W * 0.22, H * 0.22, FOIL_GOLD],
  ];
  for (const [hw, top, ink] of rings) {
    const d = arch(x, y, cx, top, hw, base);
    c = over(c, hex('#0B1245'), cov(d + 7, s) * 0.45);
    c = over(c, ink, cov(Math.abs(d) - 3.2, s) * (1 - smooth(0.62, 0.74, v)));
  }
  const gx = Math.floor(x / 16);
  const gy = Math.floor(y / 16);
  if (hash(gx + 2, gy + 9) > 0.88 && v < 0.74)
    c = over(c, hex('#CFE0FF'), cov(circle(x, y, gx * 16 + 4 + hash(gx, gy) * 8, gy * 16 + 4 + hash(gy, gx) * 8, 0.6), s) * 0.6);
  return [...c, 255];
};

// ---------- Staff badge: dark steel, a lanyard clip and a landscape badge above the plate ----------
export const staffPoster: Painter = (x, y, W, H, s) => {
  const v = y / H;
  let c = mixRgb(hex('#141C24'), hex('#2B3A47'), smooth(0.1, 0.4, v));
  c = mixRgb(c, hex('#141C24'), smooth(0.7, 0.92, v));
  const dots = (Math.floor(x / 14) + Math.floor(y / 14)) % 2 === 0 && hash(Math.floor(x / 14), Math.floor(y / 14)) > 0.5;
  if (dots) c = over(c, hex('#5A6C7C'), cov(circle(x % 14, y % 14, 7, 7, 1), s) * 0.5 * smooth(0.12, 0.26, v) * (1 - smooth(0.6, 0.8, v)));
  const teal = hex('#0FA596');
  const ink = hex('#2A323A');
  const bx = W * 0.5;
  const by = H * 0.215;
  const clipY = H * 0.125;
  for (const sx of [W * 0.2, W * 0.8]) {
    const strap = seg(x, y, sx, 0, bx, clipY) - 7;
    c = over(c, teal, cov(strap, s) * smooth(0.04, 0.1, v));
    c = over(c, hex('#0A6F65'), cov(Math.abs(strap + 3.5) - 1, s) * 0.55);
  }
  const [rx, ry] = rot(x, y, bx, by, -3);
  const hw = W * 0.235;
  const hh = H * 0.093;
  const badge = box(rx, ry, bx, by, hw, hh, 9);
  c = over(c, hex('#0B1117'), cov(box(rx + 3, ry + 4, bx, by, hw, hh, 9), s) * 0.5);
  c = over(c, hex('#FFFFFF'), cov(badge, s));
  c = over(c, hex('#1E262E'), cov(box(rx, ry, bx, by - hh, W * 0.05, 3.5, 3.5), s));
  c = over(c, teal, cov(box(rx, ry, bx, by + hh * 0.78, hw, hh * 0.22, 0), s) * cov(badge, s));
  c = over(c, ink, cov(circle(rx, ry, bx - hw * 0.55, by + 2, hh * 0.52), s));
  for (const [i, w] of [[0, 0.5], [1, 0.38], [2, 0.44]] as const)
    c = over(c, hex('#B7C2CD'), cov(box(rx, ry, bx + hw * (0.12 + w * 0.45), by - hh * 0.4 + i * hh * 0.4, hw * w * 0.45, 2.2, 2.2), s));
  return [...c, 255];
};

// ---------- Visitor pass: a sunburst of yellows from a clock face that sits above the plate ----------
export const visitorPoster: Painter = (x, y, W, H, s) => {
  const v = y / H;
  const ink = hex('#281A08');
  let c = mixRgb(hex('#2A1C06'), hex('#FDD93A'), smooth(0.06, 0.22, v));
  c = mixRgb(c, hex('#FACC15'), smooth(0.3, 0.5, v));
  const cx = W * 0.5;
  const cy = H * 0.2;
  const ang = Math.atan2(y - cy, x - cx);
  const burst = Math.floor(((ang + Math.PI) / TAU) * 36) % 2 === 0;
  const fade = smooth(0.08, 0.22, v) * (1 - smooth(0.7, 0.86, v));
  c = over(c, hex('#FFE77A'), (burst ? 0.55 : 0) * fade * clamp(1.4 - Math.hypot(x - cx, y - cy) / W));
  c = mixRgb(c, hex('#2A1C06'), smooth(0.72, 0.92, v));
  const R = H * 0.093;
  const d = Math.hypot(x - cx, y - cy);
  c = over(c, hex('#B88A00'), cov(d - R - 4, s) * 0.4);
  c = over(c, hex('#FFF8DC'), cov(d - R, s));
  c = over(c, ink, cov(Math.abs(d - R) - 2.4, s));
  for (let i = 0; i < 12; i++) {
    const a = (i * TAU) / 12;
    const big = i % 3 === 0;
    c = over(c, ink, cov(seg(x, y, cx + Math.sin(a) * R * (big ? 0.76 : 0.86), cy - Math.cos(a) * R * (big ? 0.76 : 0.86), cx + Math.sin(a) * R * 0.93, cy - Math.cos(a) * R * 0.93) - (big ? 1.6 : 1), s));
  }
  c = over(c, ink, cov(seg(x, y, cx, cy, cx + Math.sin(0.5) * R * 0.52, cy - Math.cos(0.5) * R * 0.52) - 2.4, s));
  c = over(c, hex('#6E4800'), cov(seg(x, y, cx, cy, cx + Math.sin(2.4) * R * 0.72, cy - Math.cos(2.4) * R * 0.72) - 1.6, s));
  c = over(c, ink, cov(d - 3.6, s));
  return [...c, 255];
};

// ---------- Guest pass: a lit doorway above the plate, its light spilling out to both sides ----------
export const guestPoster: Painter = (x, y, W, H, s) => {
  const v = y / H;
  let c = mixRgb(hex('#3A1500'), hex('#B54000'), smooth(0.03, 0.3, v));
  c = mixRgb(c, hex('#D9601A'), smooth(0.4, 0.7, v) * 0.7);
  const cx = W * 0.5;
  const doorW = W * 0.125;
  const top = H * 0.1;
  const floorY = H * 0.285;
  const arch2 = Math.min(box(x, y, cx, (top + floorY) / 2 + doorW * 0.5, doorW, (floorY - top) / 2 - doorW * 0.5, 0), circle(x, y, cx, top + doorW, doorW));
  const light = mixRgb(hex('#FFE7A8'), hex('#FFB65C'), smooth(top, floorY, y));
  c = over(c, hex('#FFC27A'), clamp(1 - (arch2 + 60) / 110) ** 2 * 0.5 * (1 - smooth(0.7, 0.86, v)));
  c = over(c, hex('#5A2300'), cov(arch2 - 6, s));
  c = over(c, light, cov(arch2, s));
  const t = clamp((y - floorY) / (H * 0.05));
  c = over(c, hex('#FFC27A'), smooth(floorY - 1, floorY + 2, y) * (1 - t) * 0.6 * clamp(1 - Math.abs(x - cx) / (W * 0.55)));
  c = over(c, hex('#3A1500'), cov(circle(x, y, cx, H * 0.2, W * 0.017), s));
  c = over(c, hex('#3A1500'), cov(ellipse(x, y, cx, H * 0.255, W * 0.034, H * 0.04), s) * cov(floorY - 2 - y, s));
  c = over(c, hex('#3A1500'), smooth(0.8, 0.96, v));
  return [...c, 255];
};

// ---------- Timed ticket: a moss gallery arch with a sundial arc of twelve ticks, one lit ----------
const MOSS = hex('#264624');
const LIME = hex('#C4E27C');
function timedScene(x: number, y: number, W: number, H: number, s: number, detail: boolean) {
  const v = y / H;
  let c = mixRgb(hex('#122A12'), MOSS, smooth(0.04, 0.4, v));
  c = mixRgb(c, hex('#3C6C38'), smooth(0.4, 0.72, v) * 0.8);
  c = mixRgb(c, hex('#122A12'), smooth(0.76, 0.95, v));
  const cx = W * 0.5;
  const doorW = W * 0.3;
  const top = H * 0.2;
  const floorY = H * 0.74;
  const arch = Math.min(box(x, y, cx, (top + floorY) / 2 + doorW * 0.5, doorW, (floorY - top) / 2 - doorW * 0.5, 0), circle(x, y, cx, top + doorW, doorW));
  c = over(c, hex('#1B3419'), cov(arch, s) * 0.85);
  c = over(c, hex('#FFF8E7'), cov(Math.abs(arch + 9) - 1.6, s) * 0.55);
  if (!detail) return c;
  // Light shaft onto the floor.
  const t = clamp((y - floorY) / (H * 0.12));
  c = over(c, LIME, cov(Math.abs(x - cx - t * W * 0.12) - doorW * (0.7 + t * 0.5), s) * smooth(floorY - 1, floorY + 2, y) * (1 - t) * 0.3);
  // Twelve ticks on a half circle; the fifth is the booked slot.
  const sy = top + doorW * 1.25;
  const R = doorW * 0.62;
  for (let i = 0; i < 12; i++) {
    const a = Math.PI * (1 + i / 11);
    const px = cx + Math.cos(a) * R;
    const py = sy + Math.sin(a) * R * 1.1;
    const lit = i === 4;
    if (lit) c = over(c, LIME, clamp(1 - Math.hypot(x - px, y - py) / 46) ** 2 * 0.5);
    c = over(c, lit ? LIME : hex('#9DBA66'), cov(circle(x, y, px, py, lit ? 5.5 : 2.6), s));
  }
  c = over(c, LIME, cov(seg(x, y, cx, sy, cx + Math.cos(Math.PI * (1 + 4 / 11)) * R * 0.8, sy + Math.sin(Math.PI * (1 + 4 / 11)) * R * 0.88) - 1.8, s));
  c = over(c, LIME, cov(circle(x, y, cx, sy, 4), s));
  return c;
}
export const timedPoster: Painter = (x, y, W, H, s) => [...timedScene(x, y, W, H, s, true), 255];
export const timedBackground: Painter = (x, y, W, H, s) => [...timedScene(x, y, W, H, s, false), 255];
export const timedThumb: Painter = (x, y, W, H, s) => {
  const tile = cov(box(x, y, W / 2, H / 2, W / 2, H / 2, 14), s);
  let c = mixRgb(hex('#356033'), hex('#122A12'), y / H);
  const cx = W / 2;
  const arch = Math.min(box(x, y, cx, H * 0.72, W * 0.26, H * 0.34, 0), circle(x, y, cx, H * 0.4, W * 0.26));
  c = over(c, hex('#1B3419'), cov(arch, s));
  c = over(c, hex('#FFF8E7'), cov(Math.abs(arch + 3) - 1, s) * 0.6);
  for (let i = 0; i < 12; i++) {
    const a = Math.PI * (1 + i / 11);
    c = over(c, i === 4 ? LIME : hex('#9DBA66'), cov(circle(x, y, cx + Math.cos(a) * W * 0.17, H * 0.5 + Math.sin(a) * W * 0.17, i === 4 ? 3 : 1.7), s));
  }
  return [...c, Math.round(tile * 255)];
};
