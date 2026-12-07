import { COLORS } from './pdf-kit.ts';
import { CAMERA_WASH } from './staff-kit-camera.ts';
import type { KitPage } from './staff-kit-model.ts';
import { MEET_COPY } from './staff-kit-practice-copy-meet.ts';
import { aimCorners, hatched, tint } from './staff-kit-shapes.ts';
import { pt, WHITE } from './staff-kit-tokens.ts';

/** The drawings of G Accepted passes: pass tiles, the camera glass and the forms' small art. Sizes in mm. */

type Box = { x: number; y: number; w: number; h: number };
type TextStyle = Parameters<KitPage['text']>[3];
export interface TileText {
  name: TextStyle;
  sub: TextStyle;
  code: TextStyle;
}

const A = MEET_COPY.accepted;

/** The hatched code box with CODE in it. */
export function codeBox(page: KitPage, b: Box, st: TextStyle): void {
  hatched(page, b, { color: '#c9ced8', gap: pt(3), stroke: COLORS.ink, w: pt(0.75), r: pt(2) });
  page.text(A.code, b.x, b.y + (b.h - page.pen.lineHeight(st)) / 2, st, 'center', b.w);
}

/** The org's logo square: the accent with a white lozenge. */
export function logoMark(page: KitPage, x: number, y: number, s: number, accent: string): void {
  page.rect({ x, y, w: s, h: s }, { fill: accent, r: s * 0.18 });
  const cx = x + s / 2;
  page.poly(
    [
      [cx, y + s * 0.18],
      [cx + s * 0.16, y + s / 2],
      [cx, y + s * 0.82],
      [cx - s * 0.16, y + s / 2],
    ],
    { fill: WHITE },
  );
}

/** The height a pass tile needs at width `w`: the name wraps, nothing is cut. */
export function tileH(page: KitPage, w: number, name: string, sub: string, t: TileText): number {
  const s = Math.min(pt(34), w * 0.3);
  const tw = w - s - pt(22);
  const text =
    page.pen.paraHeight(name, tw, t.name) + (sub ? page.pen.paraHeight(sub, tw, t.sub) : 0);
  return Math.max(s + pt(16), pt(8) + pt(11) + pt(4) + text + pt(8));
}

/** A pass as staff see it: tinted face, logo, name, first field and the code box at right. */
export function passTile(
  page: KitPage,
  b: Box,
  name: string,
  sub: string,
  accent: string,
  t: TileText,
): void {
  page.rect(b, { fill: tint(accent, 0.09), stroke: COLORS.ink, w: pt(1), r: pt(6) });
  const pad = Math.min(pt(8), b.h * 0.12);
  const s = Math.min(pt(34), b.w * 0.3, b.h - 2 * pad);
  const logo = Math.min(pt(11), b.h * 0.2);
  logoMark(page, b.x + pad, b.y + pad, logo, accent);
  const tw = b.w - s - 2 * pad - pt(4);
  const word = Math.max(...name.split(' ').map((n) => page.pen.measure(n, t.name)));
  const nm = word > tw ? { ...t.name, size: Math.max(pt(6), (t.name.size * tw) / word) } : t.name;
  let y = b.y + pad + logo + pt(4);
  y += page.para(name, b.x + pad, y, tw, nm);
  if (sub && y + page.pen.paraHeight(sub, tw, t.sub) <= b.y + b.h - pad)
    page.para(sub, b.x + pad, y, tw, t.sub);
  codeBox(page, { x: b.x + b.w - pad - s, y: b.y + (b.h - s) / 2, w: s, h: s }, t.code);
}

/** The live camera inside a screen: the wash, light hatching and the aim. */
export function cameraGlass(page: KitPage, b: Box, accent: string, aim: Box): void {
  page.rect(b, { fill: CAMERA_WASH, r: pt(3) });
  aimCorners(page, aim, accent, Math.min(pt(8), aim.w * 0.2));
}

/** The email: grey lines, the Open your pass button, and the struck "No code here". */
export function emailArt(page: KitPage, b: Box, st: TextStyle, small: TextStyle): void {
  page.rect(b, { fill: WHITE, stroke: COLORS.ink, w: pt(1), r: pt(4) });
  const p = pt(6);
  page.line(b.x + p, b.y + p, b.x + b.w * 0.75, b.y + p, COLORS.hair, pt(2));
  page.line(b.x + p, b.y + p + pt(5), b.x + b.w * 0.5, b.y + p + pt(5), COLORS.hair, pt(2));
  const bh = page.pen.lineHeight(st) + pt(6);
  const bw = Math.min(b.w - 2 * p, page.pen.measure(A.openPass, st) + pt(14));
  const by = b.y + p + pt(11);
  page.rect({ x: b.x + p, y: by, w: bw, h: bh }, { stroke: COLORS.ink, w: pt(1), r: pt(4) });
  page.text(A.openPass, b.x + p, by + pt(3), st, 'center', bw);
  const nt = A.noCode.toUpperCase();
  const nw = Math.min(b.w - 2 * p, page.pen.measure(nt, small) + pt(10));
  const nh = page.pen.lineHeight(small) + pt(4);
  const ny = by + bh + pt(5);
  page.rect({ x: b.x + p, y: ny, w: nw, h: nh }, { stroke: COLORS.ink, w: pt(0.75), r: pt(1) });
  page.text(nt, b.x + p, ny + pt(2), small, 'center', nw);
  page.line(
    b.x + p + pt(2),
    ny + nh - pt(2),
    b.x + p + nw - pt(2),
    ny + pt(2),
    COLORS.ink,
    pt(0.75),
  );
}

/** The minimum height `emailArt` needs. */
export function emailH(page: KitPage, st: TextStyle, small: TextStyle): number {
  return (
    pt(6) +
    pt(11) +
    page.pen.lineHeight(st) +
    pt(6) +
    pt(5) +
    page.pen.lineHeight(small) +
    pt(4) +
    pt(6)
  );
}

/** A portrait sheet (pass page or Paper): name, a rule and the code box. */
export function sheetArt(
  page: KitPage,
  b: Box,
  name: string,
  accent: string | null,
  t: TileText,
): void {
  page.rect(b, { fill: WHITE, stroke: COLORS.ink, w: pt(1), r: accent ? pt(4) : 0 });
  let y = b.y + pt(5);
  if (accent) {
    page.rect(
      { x: b.x + b.w / 2 - pt(1.5), y, w: pt(3), h: pt(3) },
      { stroke: accent, w: pt(0.75) },
    );
    y += pt(5);
  }
  y += page.para(name, b.x + pt(4), y, b.w - pt(8), { ...t.sub, font: 'semibold' });
  page.line(b.x + pt(6), y + pt(2), b.x + b.w - pt(6), y + pt(2), COLORS.hair, pt(0.75));
  const s = Math.min(b.w * 0.55, b.y + b.h - y - pt(9));
  codeBox(page, { x: b.x + (b.w - s) / 2, y: y + pt(5), w: s, h: s }, t.code);
}

/** Each form's icon, in the order the scanner lists them. */
export const FORM_ICON = {
  wallet: 'wallet',
  email: 'mail',
  page: 'smartphone',
  card: 'id-card',
  paper: 'file-text',
} as const;
