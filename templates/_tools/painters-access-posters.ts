// Poster artwork (358x448) for the access group. Top and foot stay calm so the logo, header and name read.
import { box, circle, clamp, cov, ellipse, hash, hex, mixRgb, over, rot, seg, smooth } from './math.ts';
import type { Painter } from './png.ts';

const TAU = Math.PI * 2;

// ---------- Access card: a 24-tick dial, lit by day on one side and dim by night on the other ----------
export const accessPoster: Painter = (x, y, W, H, s) => {
  const v = y / H;
  let c = mixRgb(hex('#0A1650'), hex('#1D3ABA'), smooth(0.04, 0.4, v));
  c = mixRgb(c, hex('#3A63E8'), smooth(0.35, 0.62, v) * 0.7);
  c = mixRgb(c, hex('#0A1650'), smooth(0.7, 0.92, v));
  const cx = W * 0.5;
  const cy = H * 0.47;
  const R = W * 0.34;
  const d = Math.hypot(x - cx, y - cy);
  c = over(c, hex('#8FB0FF'), clamp(1 - d / (R * 1.5)) ** 2.4 * 0.35);
  const ang = (Math.atan2(y - cy, x - cx) + Math.PI / 2 + TAU) % TAU;
  // Disc: day half bright, night half deep.
  const day = ang < Math.PI;
  c = over(c, day ? hex('#EAF1FF') : hex('#0F2275'), cov(d - R * 0.62, s));
  c = over(c, hex('#B9CEFF'), cov(d - R * 0.62, s) * (day ? clamp((x - cx) / (R * 0.62) + 0.2) * 0.6 : 0));
  c = over(c, hex('#CFE0FF'), cov(Math.abs(d - R * 0.62) - 1, s) * 0.9);
  // 24 ticks.
  const k = Math.round((ang / TAU) * 24) % 24;
  const a = (k / 24) * TAU - Math.PI / 2;
  const long = k % 6 === 0;
  const r0 = R * (long ? 0.74 : 0.8);
  const tick = seg(x, y, cx + Math.cos(a) * r0, cy + Math.sin(a) * r0, cx + Math.cos(a) * R, cy + Math.sin(a) * R) - (long ? 1.8 : 1.1);
  c = over(c, k < 12 ? hex('#EAF1FF') : hex('#5C79D8'), cov(tick, s));
  // Stars on the night side, a few motes elsewhere.
  const gx = Math.floor(x / 16);
  const gy = Math.floor(y / 16);
  if (hash(gx + 2, gy + 9) > 0.84 && v < 0.78)
    c = over(c, hex('#CFE0FF'), cov(circle(x, y, gx * 16 + 4 + hash(gx, gy) * 8, gy * 16 + 4 + hash(gy, gx) * 8, 0.6), s) * 0.7 * (1 - smooth(0.45, 0.8, v)));
  return [...c, 255];
};

// ---------- Staff badge: a dark steel field, a lanyard and a badge with a teal rule ----------
export const staffPoster: Painter = (x, y, W, H, s) => {
  const v = y / H;
  let c = mixRgb(hex('#141C24'), hex('#2B3A47'), smooth(0.12, 0.5, v));
  c = mixRgb(c, hex('#141C24'), smooth(0.7, 0.92, v));
  const dots = (Math.floor(x / 14) + Math.floor(y / 14)) % 2 === 0 && hash(Math.floor(x / 14), Math.floor(y / 14)) > 0.5;
  if (dots) c = over(c, hex('#5A6C7C'), cov(circle(x % 14, y % 14, 7, 7, 1), s) * 0.5 * smooth(0.14, 0.3, v) * (1 - smooth(0.7, 0.85, v)));
  const teal = hex('#0FA596');
  const ink = hex('#2A323A');
  const slotX = W * 0.5;
  const slotY = H * 0.25;
  for (const sx of [W * 0.18, W * 0.82]) {
    const strap = seg(x, y, sx, H * 0.04, slotX, slotY) - 8;
    const fade = smooth(0.1, 0.2, v);
    c = over(c, teal, cov(strap, s) * fade);
    c = over(c, hex('#0A6F65'), cov(Math.abs(strap + 4) - 1, s) * 0.55 * fade);
  }
  const [rx, ry] = rot(x, y, slotX, H * 0.43, 5);
  const badge = box(rx, ry, slotX, H * 0.43, W * 0.27, H * 0.21, 14);
  c = over(c, hex('#0B1117'), cov(box(rx + 3, ry + 5, slotX, H * 0.43, W * 0.27, H * 0.21, 14), s) * 0.45);
  c = over(c, hex('#FFFFFF'), cov(badge, s));
  c = over(c, hex('#1E262E'), cov(box(rx, ry, slotX, H * 0.25, W * 0.07, 3.5, 3.5), s));
  c = over(c, teal, cov(box(rx, ry, slotX, H * 0.51, W * 0.27, H * 0.035, 0), s) * cov(badge, s));
  c = over(c, ink, cov(circle(rx, ry, slotX - W * 0.11, H * 0.415, W * 0.065), s));
  for (const [i, w] of [[0, 0.17], [1, 0.12], [2, 0.15]] as const)
    c = over(c, hex('#B7C2CD'), cov(box(rx, ry, slotX + W * 0.07, H * (0.385 + i * 0.03), W * w * 0.5, 2.2, 2.2), s));
  return [...c, 255];
};

// ---------- Visitor pass: a sunburst of yellows behind a clock face ----------
export const visitorPoster: Painter = (x, y, W, H, s) => {
  const v = y / H;
  const ink = hex('#281A08');
  let c = mixRgb(hex('#2A1C06'), hex('#FDD93A'), smooth(0.1, 0.3, v));
  c = mixRgb(c, hex('#FACC15'), smooth(0.3, 0.5, v));
  const cx = W * 0.5;
  const cy = H * 0.37;
  const ang = Math.atan2(y - cy, x - cx);
  const burst = Math.floor(((ang + Math.PI) / TAU) * 28) % 2 === 0;
  const fade = smooth(0.1, 0.3, v) * (1 - smooth(0.62, 0.8, v));
  c = over(c, hex('#FFE77A'), (burst ? 0.55 : 0) * fade * clamp(1.15 - Math.hypot(x - cx, y - cy) / W));
  c = mixRgb(c, hex('#2A1C06'), smooth(0.68, 0.9, v));
  const R = W * 0.24;
  const d = Math.hypot(x - cx, y - cy);
  c = over(c, hex('#B88A00'), cov(d - R - 4, s) * 0.4);
  c = over(c, hex('#FFF8DC'), cov(d - R, s));
  c = over(c, ink, cov(Math.abs(d - R) - 3, s));
  for (let i = 0; i < 12; i++) {
    const a = (i * TAU) / 12;
    const big = i % 3 === 0;
    c = over(c, ink, cov(seg(x, y, cx + Math.sin(a) * R * (big ? 0.78 : 0.86), cy - Math.cos(a) * R * (big ? 0.78 : 0.86), cx + Math.sin(a) * R * 0.94, cy - Math.cos(a) * R * 0.94) - (big ? 2 : 1.2), s));
  }
  c = over(c, ink, cov(seg(x, y, cx, cy, cx + Math.sin(0.5) * R * 0.5, cy - Math.cos(0.5) * R * 0.5) - 3, s));
  c = over(c, hex('#6E4800'), cov(seg(x, y, cx, cy, cx + Math.sin(2.4) * R * 0.7, cy - Math.cos(2.4) * R * 0.7) - 2, s));
  c = over(c, ink, cov(d - 5, s));
  return [...c, 255];
};

// ---------- Guest pass: a lit doorway, light spilling onto the floor ----------
export const guestPoster: Painter = (x, y, W, H, s) => {
  const v = y / H;
  let c = mixRgb(hex('#3A1500'), hex('#B54000'), smooth(0.03, 0.38, v));
  c = mixRgb(c, hex('#D9601A'), smooth(0.4, 0.7, v) * 0.7);
  const cx = W * 0.5;
  const doorW = W * 0.24;
  const top = H * 0.2;
  const floorY = H * 0.74;
  const arch = Math.min(box(x, y, cx, (top + floorY) / 2 + doorW * 0.5, doorW, (floorY - top) / 2 - doorW * 0.5, 0), circle(x, y, cx, top + doorW, doorW));
  const light = mixRgb(hex('#FFE7A8'), hex('#FFB65C'), smooth(top, floorY, y));
  c = over(c, hex('#FFC27A'), clamp(1 - (arch + 50) / 80) ** 2 * 0.35 * (1 - smooth(0.82, 0.92, v)));
  c = over(c, hex('#5A2300'), cov(arch - 7, s));
  c = over(c, light, cov(arch, s));
  // Beam on the floor.
  const t = clamp((y - floorY) / (H * 0.14));
  const half = doorW * (1 + t * 1.1);
  c = over(c, hex('#FFC27A'), cov(Math.abs(x - cx) - half, s) * smooth(floorY - 1, floorY + 2, y) * (1 - t) ** 1.2 * 0.7);
  // A silhouette in the doorway.
  c = over(c, hex('#3A1500'), cov(circle(x, y, cx, H * 0.43, W * 0.045), s));
  c = over(c, hex('#3A1500'), cov(ellipse(x, y, cx, H * 0.6, W * 0.09, H * 0.1), s) * cov(H * 0.48 - y, s));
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
