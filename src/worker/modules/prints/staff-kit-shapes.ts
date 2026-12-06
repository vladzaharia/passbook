import { COLORS } from './pdf-kit.ts';
import type { KitPage, Radius } from './staff-kit-model.ts';
import { pt, WHITE } from './staff-kit-tokens.ts';

/** Drawn furniture shared by the kit's guides: chips, discs, device frames, arrows, and hatching. All sizes in mm. */

type Box = { x: number; y: number; w: number; h: number };
type TextStyle = Parameters<KitPage['text']>[3];

const n = (v: number): string => (Math.round(v * 1000) / 1000).toString();

/** `hex` mixed with white: `k` of the colour, the rest paper. The light wash behind org-colour shapes. */
export function tint(hex: string, k = 0.09): string {
  const c = [1, 3, 5].map((i) => {
    const v = Number.parseInt(hex.slice(i, i + 2), 16);
    return Math.round(255 - (255 - v) * k)
      .toString(16)
      .padStart(2, '0');
  });
  return `#${c.join('')}`;
}

/** SVG path data for a circle. */
export function circleD(cx: number, cy: number, r: number): string {
  return `M${n(cx - r)} ${n(cy)}A${n(r)} ${n(r)} 0 1 0 ${n(cx + r)} ${n(cy)}A${n(r)} ${n(r)} 0 1 0 ${n(cx - r)} ${n(cy)}Z`;
}

/** A disc of diameter `d`, with an optional centred label. */
export function disc(
  page: KitPage,
  cx: number,
  cy: number,
  d: number,
  o: { fill?: string; stroke?: string; w?: number; label?: string; st?: TextStyle } = {},
): void {
  page.path(circleD(cx, cy, d / 2), {
    ...(o.fill ? { fill: o.fill } : {}),
    ...(o.stroke ? { stroke: o.stroke, w: o.w ?? pt(0.75) } : {}),
  });
  if (o.label && o.st)
    page.text(o.label, cx - d, cy - page.pen.lineHeight(o.st) / 2, o.st, 'center', 2 * d);
}

/** Diagonal hatching inside a box, then an optional outline. The "printed art goes here" fill. */
export function hatched(
  page: KitPage,
  b: Box,
  o: { color?: string; gap?: number; stroke?: string; w?: number; r?: Radius } = {},
): void {
  const { x, y, w, h } = b;
  page.poly(
    [
      [x, y],
      [x + w, y],
      [x + w, y + h],
      [x, y + h],
    ],
    { fill: WHITE, hatch: { color: o.color ?? COLORS.hair, gap: o.gap ?? pt(4), w: pt(0.75) } },
  );
  if (o.stroke) page.rect(b, { stroke: o.stroke, w: o.w ?? pt(1), r: o.r ?? 0 });
}

export interface ChipStyle {
  st: TextStyle;
  stroke?: string;
  w?: number;
  fill?: string;
  /** A filled dot before the text, in this colour. */
  dot?: string;
  /** An icon before the text, drawn in the text colour. */
  icon?: string;
  dash?: [number, number];
  /** Corner radius; a pill by default. */
  r?: number;
  padX?: number;
  padY?: number;
}

/** The size a chip takes. */
export function chipSize(page: KitPage, text: string, s: ChipStyle): { w: number; h: number } {
  const padX = s.padX ?? pt(8);
  const dot = s.dot ? pt(11) : s.icon ? page.pen.lineHeight(s.st) * 0.8 + pt(4) : 0;
  return {
    w: page.pen.measure(text, s.st) + 2 * padX + dot,
    h: page.pen.lineHeight(s.st) + 2 * (s.padY ?? pt(3)),
  };
}

/** An outlined label: role chips, time pills, status chips, buttons. Drawn with its top-left at x, y. Returns its size. */
export function chip(
  page: KitPage,
  text: string,
  x: number,
  y: number,
  s: ChipStyle,
): { w: number; h: number } {
  const { w, h } = chipSize(page, text, s);
  page.rect(
    { x, y, w, h },
    {
      ...(s.fill ? { fill: s.fill } : {}),
      stroke: s.stroke ?? COLORS.ink,
      w: s.w ?? pt(0.75),
      r: s.r ?? h / 2,
      ...(s.dash ? { dash: s.dash } : {}),
    },
  );
  const padX = s.padX ?? pt(8);
  let tx = x + padX;
  if (s.dot) {
    disc(page, tx + pt(3), y + h / 2, pt(6), { fill: s.dot });
    tx += pt(11);
  } else if (s.icon) {
    const ic = page.pen.lineHeight(s.st) * 0.8;
    page.icon(s.icon, tx, y + (h - ic) / 2, ic, s.st.color);
    tx += ic + pt(4);
  }
  page.text(text, tx, y + (h - page.pen.lineHeight(s.st)) / 2, s.st);
  return { w, h };
}

/** A straight arrow with an open head at (x2, y2). */
export function arrow(
  page: KitPage,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string = COLORS.muted,
  w: number = pt(1.25),
): void {
  const a = Math.atan2(y2 - y1, x2 - x1);
  const l = pt(4);
  const p = (t: number) => `${n(x2 - l * Math.cos(a + t))} ${n(y2 - l * Math.sin(a + t))}`;
  page.path(`M${n(x1)} ${n(y1)}L${n(x2)} ${n(y2)}M${p(0.6)}L${n(x2)} ${n(y2)}L${p(-0.6)}`, {
    stroke: color,
    w,
  });
}

/** A phone or tablet outline with its notch. Returns the screen box inside it. */
export function deviceFrame(page: KitPage, b: Box, kind: 'phone' | 'tablet'): Box {
  const phone = kind === 'phone';
  page.rect(b, {
    fill: WHITE,
    stroke: COLORS.ink,
    w: phone ? pt(1.25) : pt(2),
    r: phone ? pt(13) : pt(8),
  });
  const pad = phone ? pt(4) : pt(6);
  if (phone) {
    const nw = Math.min(pt(22), b.w * 0.3);
    page.rect(
      { x: b.x + (b.w - nw) / 2, y: b.y + pt(7), w: nw, h: pt(5) },
      { fill: COLORS.ink, r: pt(2.5) },
    );
  }
  const top = phone ? pt(15) : pad;
  const s = { x: b.x + pad, y: b.y + top, w: b.w - 2 * pad, h: b.h - top - pad };
  page.rect(s, { stroke: COLORS.hair, w: pt(0.5), r: phone ? pt(9) : pt(4) });
  return s;
}

/** Four corner brackets just inside a box: the camera's aim. */
export function aimCorners(page: KitPage, b: Box, color: string, arm = pt(9)): void {
  const w = pt(1.5);
  for (const [cx, cy, dx, dy] of [
    [b.x, b.y, 1, 1],
    [b.x + b.w, b.y, -1, 1],
    [b.x, b.y + b.h, 1, -1],
    [b.x + b.w, b.y + b.h, -1, -1],
  ] as const)
    page.path(`M${n(cx)} ${n(cy + dy * arm)}L${n(cx)} ${n(cy)}L${n(cx + dx * arm)} ${n(cy)}`, {
      stroke: color,
      w,
    });
}

/** A phone screen seen front-on and cropped: a double rounded outline with the earpiece bar. Returns the content box inside. */
export function screenCard(page: KitPage, b: Box): Box {
  page.rect(b, { fill: WHITE, stroke: COLORS.ink, w: pt(1.25), r: pt(12) });
  const i = pt(4);
  page.rect(
    { x: b.x + i, y: b.y + i, w: b.w - 2 * i, h: b.h - 2 * i },
    { stroke: COLORS.hair, w: pt(0.75), r: pt(9) },
  );
  const bw = Math.min(pt(28), b.w * 0.2);
  page.rect(
    { x: b.x + (b.w - bw) / 2, y: b.y + pt(10), w: bw, h: pt(4.5) },
    { fill: COLORS.ink, r: pt(2.25) },
  );
  const pad = pt(12);
  const top = pt(24);
  return { x: b.x + pad, y: b.y + top, w: b.w - 2 * pad, h: b.h - top - pt(8) };
}

/** A numbered step marker: an accent disc with the number in white. */
export function stepDisc(
  page: KitPage,
  x: number,
  y: number,
  d: number,
  label: string,
  accent: string,
  st: TextStyle,
): void {
  disc(page, x + d / 2, y + d / 2, d, { fill: accent, label, st: { ...st, color: WHITE } });
}

/**
 * A run-in head: `head` in `bold`, then `rest` in `st` on the same line, wrapping under it. Returns the
 * height; draws only when `draw`.
 */
export function runIn(
  page: KitPage,
  head: string,
  rest: string,
  x: number,
  y: number,
  w: number,
  bold: TextStyle,
  st: TextStyle,
  draw = true,
): number {
  const lh = Math.max(page.pen.lineHeight(bold), page.pen.lineHeight(st));
  const hw = page.pen.measure(`${head} `, bold);
  if (hw > w * 0.7) {
    const hh = page.pen.paraHeight(head, w, bold);
    if (draw) page.para(head, x, y, w, bold);
    if (draw && rest) page.para(rest, x, y + hh, w, st);
    return hh + (rest ? page.pen.paraHeight(rest, w, st) : 0);
  }
  if (draw) page.text(head, x, y, bold);
  const words = rest.split(' ').filter(Boolean);
  let first = '';
  while (words.length && page.pen.measure(`${first} ${words[0]}`.trim(), st) <= w - hw)
    first = `${first} ${words.shift()}`.trim();
  if (draw && first) page.text(first, x + hw, y, st);
  const left = words.join(' ');
  if (!left) return lh;
  if (draw) page.para(left, x, y + lh, w, st);
  return lh + page.pen.paraHeight(left, w, st);
}

/** Guilloche waves across a box: soft lines `gap` apart, each a gentle sine end to end, kept inside the box. */
export function waves(page: KitPage, b: Box, color: string, gap: number, w = pt(0.75)): void {
  const amp = gap * 0.3;
  const segs = Math.max(2, Math.round(b.w / 22));
  const half = b.w / segs;
  for (let i = 0, y = b.y + gap * 0.8; y < b.y + b.h - amp - 0.5; i++, y += gap) {
    const lift = 0.6 + 0.4 * Math.sin(i * 0.9);
    let d = `M${n(b.x)} ${n(y)}`;
    for (let s = 0; s < segs; s++) {
      const x = b.x + s * half;
      d += `Q${n(x + half / 2)} ${n(y + (s % 2 ? 2 : -2) * amp * lift)} ${n(x + half)} ${n(y)}`;
    }
    page.path(d, { stroke: color, w });
  }
}
