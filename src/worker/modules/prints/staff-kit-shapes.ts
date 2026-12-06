import { COLORS } from './pdf-kit.ts';
import type { KitPage, Radius } from './staff-kit-model.ts';
import { pt, WHITE } from './staff-kit-tokens.ts';

/** Drawn furniture shared by the kit's guides: chips, discs, device frames, arrows, hatching and the stage. All sizes in mm. */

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

/**
 * The proscenium: a rounded arch in the org colour, tinted curtains swagged into the top corners
 * with an inner fold, a floor line in ink and the org's X mark centre stage. Drawn to fill `b`; the
 * floor is its bottom edge.
 */
export function stageFrame(page: KitPage, b: Box, accent: string): void {
  const sx = b.w / 540;
  const sy = b.h / 330;
  const px = (v: number) => n(b.x + v * sx);
  const py = (v: number) => n(b.y + v * sy);
  const r = Math.min(56 * sx, 56 * sy);
  const rx = r / sx;
  const curtainL = `M${px(156.3)} ${py(0)}C${px(156.3)} ${py(52.1)} ${px(113.7)} ${py(95.5)} ${px(0)} ${py(109.4)}`;
  const curtainR = `M${px(383.7)} ${py(0)}C${px(383.7)} ${py(52.1)} ${px(426.3)} ${py(95.5)} ${px(540)} ${py(109.4)}`;
  const wash = tint(accent);
  page.path(`${curtainL}L${px(0)} ${py(rx)}A${n(r)} ${n(r)} 0 0 1 ${px(rx)} ${py(0)}Z`, {
    fill: wash,
  });
  page.path(`${curtainR}L${px(540)} ${py(rx)}A${n(r)} ${n(r)} 0 0 0 ${px(540 - rx)} ${py(0)}Z`, {
    fill: wash,
  });
  const fold = `M${px(71)} ${py(0)}C${px(71)} ${py(17.4)} ${px(48.3)} ${py(43.4)} ${px(0)} ${py(53.8)}M${px(469)} ${py(0)}C${px(469)} ${py(17.4)} ${px(491.7)} ${py(43.4)} ${px(540)} ${py(53.8)}`;
  page.path(`${curtainL}${curtainR}${fold}`, { stroke: accent, w: pt(1.25) });
  page.path(
    `M${px(0)} ${py(330)}V${py(rx)}A${n(r)} ${n(r)} 0 0 1 ${px(rx)} ${py(0)}H${px(540 - rx)}A${n(r)} ${n(r)} 0 0 1 ${px(540)} ${py(rx)}V${py(330)}`,
    { stroke: accent, w: pt(2.5) },
  );
  page.line(b.x - pt(2), b.y + b.h, b.x + b.w + pt(2), b.y + b.h, COLORS.ink, pt(1));
  page.path(
    `M${px(256)} ${py(321)}L${px(284)} ${py(328)}M${px(284)} ${py(321)}L${px(256)} ${py(328)}`,
    {
      stroke: accent,
      w: pt(2.5),
    },
  );
}

/** A speech bubble with its tail on the left or right edge, pointing out at the speaker. `x` is the bubble's left. Returns its box. */
export function speech(
  page: KitPage,
  x: number,
  midY: number,
  text: string,
  st: TextStyle,
  tail: 'left' | 'right',
  maxW = 1e9,
): Box {
  const pad = pt(8);
  const lines = page.pen.wrap(text, maxW - 2 * pad, st);
  const lh = page.pen.lineHeight(st);
  const w = Math.max(...lines.map((l) => page.pen.measure(l, st))) + 2 * pad;
  const h = lines.length * lh + 2 * pad;
  const b = { x, y: midY - h / 2, w, h };
  page.rect(b, { fill: WHITE, stroke: COLORS.ink, w: pt(1), r: pt(8) });
  const t = pt(5);
  const ex = tail === 'left' ? x : x + w;
  const dx = tail === 'left' ? -t : t;
  page.line(ex, midY - t + pt(0.5), ex, midY + t - pt(0.5), WHITE, pt(1.6));
  page.path(`M${n(ex)} ${n(midY - t)}L${n(ex + dx)} ${n(midY)}L${n(ex)} ${n(midY + t)}`, {
    stroke: COLORS.ink,
    w: pt(1),
  });
  lines.forEach((l, i) => {
    page.text(l, x + pad, b.y + pad + i * lh, st);
  });
  return b;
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
