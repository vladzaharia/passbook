import { COLORS } from './pdf-kit.ts';
import type { KitPage } from './staff-kit-model.ts';
import { aimCorners, circleD, disc } from './staff-kit-shapes.ts';
import { pt, VERDICT_COLORS, WHITE } from './staff-kit-tokens.ts';

/** The camera-first scanner drawn on paper: full-screen camera, aim, the bottom input bar. All sizes in mm. */

type Box = { x: number; y: number; w: number; h: number };
type TextStyle = Parameters<KitPage['text']>[3];

/** The live camera's wash on paper: a cool grey that still reads as a screen in mono print. */
export const CAMERA_WASH = '#E3E6EC';

const n = (v: number): string => (Math.round(v * 1000) / 1000).toString();

/**
 * The bottom input bar: the camera button (on), the reader chip with its ready dot, and at right the
 * Check in / Look up toggle with Check in on. Drawn as a floating band `h` tall at the bottom of `b`.
 * Returns the bar's box.
 */
export function inputBar(page: KitPage, b: Box, h: number, o: { reader?: boolean } = {}): Box {
  const inset = Math.min(pt(3), h * 0.2);
  const bar = { x: b.x + inset, y: b.y + b.h - h - inset, w: b.w - 2 * inset, h };
  page.rect(bar, { fill: WHITE, stroke: COLORS.hair, w: pt(0.5), r: h / 2 });
  const d = h * 0.72;
  const cy = bar.y + h / 2;
  const x0 = bar.x + (h - d) / 2;
  // Camera button, on.
  disc(page, x0 + d / 2, cy, d, { fill: COLORS.ink });
  const cw = d * 0.5;
  page.rect(
    { x: x0 + (d - cw) / 2, y: cy - cw * 0.32, w: cw, h: cw * 0.7 },
    {
      stroke: WHITE,
      w: pt(0.6),
      r: cw * 0.12,
    },
  );
  disc(page, x0 + d / 2, cy + cw * 0.03, cw * 0.32, { stroke: WHITE, w: pt(0.6) });
  // Reader chip: three arcs and the ready dot.
  if (o.reader !== false) readerChip(page, x0 + d + h * 0.18, cy, d);
  // The mode toggle: Check in (on) and Look up.
  const tw = d * 1.9;
  const tx = bar.x + bar.w - (h - d) / 2 - tw;
  page.rect({ x: tx, y: cy - d / 2, w: tw, h: d }, { stroke: COLORS.hair, w: pt(0.6), r: d / 2 });
  const on = d * 0.86;
  disc(page, tx + d / 2, cy, on, { fill: COLORS.ink });
  const t = on * 0.22;
  page.path(
    `M${n(tx + d / 2 - t)} ${n(cy)}L${n(tx + d / 2 - t * 0.2)} ${n(cy + t * 0.8)}L${n(tx + d / 2 + t * 1.1)} ${n(cy - t * 0.8)}`,
    { stroke: WHITE, w: pt(0.8) },
  );
  const sx = tx + tw - d / 2;
  page.path(circleD(sx - d * 0.04, cy - d * 0.04, d * 0.16), { stroke: COLORS.ink, w: pt(0.6) });
  page.line(sx + d * 0.08, cy + d * 0.08, sx + d * 0.2, cy + d * 0.2, COLORS.ink, pt(0.6));
  return bar;
}

function readerChip(page: KitPage, rx: number, cy: number, d: number): void {
  const rw = d * 1.35;
  page.rect({ x: rx, y: cy - d / 2, w: rw, h: d }, { stroke: COLORS.hair, w: pt(0.6), r: d / 2 });
  const ax = rx + d * 0.42;
  for (const r of [0.12, 0.22, 0.32])
    page.path(
      `M${n(ax + d * r * 0.5)} ${n(cy - d * r)}A${n(d * r)} ${n(d * r)} 0 0 1 ${n(ax + d * r * 0.5)} ${n(cy + d * r)}`,
      { stroke: COLORS.ink, w: pt(0.6) },
    );
  disc(page, rx + rw - d * 0.38, cy, d * 0.2, { fill: VERDICT_COLORS.green });
}

/**
 * A phone screen in the camera-first scanner, drawn inside a `screenCard` box: the camera fills the
 * glass, a status capsule sits on top when `capsule` is given, the aim is centred in what is left, and
 * the input bar runs along the bottom. Returns the aim's box.
 */
export function cameraScreen(
  page: KitPage,
  card: Box,
  accent: string,
  o: { capsule?: { title: string; sub?: string; st: TextStyle; subSt: TextStyle } } = {},
): Box {
  const i = pt(4);
  const glass = { x: card.x + i, y: card.y + i, w: card.w - 2 * i, h: card.h - 2 * i };
  page.rect(glass, { fill: CAMERA_WASH, r: pt(9) });
  const bw = Math.min(pt(28), card.w * 0.2);
  page.rect(
    { x: card.x + (card.w - bw) / 2, y: card.y + pt(10), w: bw, h: pt(4.5) },
    { fill: COLORS.ink, r: pt(2.25) },
  );
  let top = card.y + pt(18);
  const c = o.capsule;
  if (c) {
    const lh = page.pen.lineHeight(c.st);
    const sh = c.sub ? page.pen.lineHeight(c.subSt) : 0;
    const pad = pt(4);
    const box = { x: glass.x + pt(4), y: top, w: glass.w - pt(8), h: lh + sh + 2 * pad };
    page.rect(box, { fill: WHITE, r: Math.min(box.h / 2, pt(8)) });
    page.text(c.title, box.x + pt(7), box.y + pad, c.st);
    if (c.sub) {
      const dd = sh * 0.45;
      disc(page, box.x + pt(7) + dd / 2, box.y + pad + lh + sh / 2, dd, {
        fill: VERDICT_COLORS.green,
      });
      page.text(c.sub, box.x + pt(7) + dd + pt(3), box.y + pad + lh, c.subSt);
    }
    top = box.y + box.h + pt(4);
  }
  const barH = Math.min(pt(17), glass.h * 0.22);
  inputBar(page, glass, barH);
  const bottom = glass.y + glass.h - barH - pt(6);
  const s = Math.max(0, Math.min(glass.w * 0.62, bottom - top));
  const aim = { x: glass.x + (glass.w - s) / 2, y: top + (bottom - top - s) / 2, w: s, h: s };
  aimCorners(page, aim, accent, Math.max(pt(4), s * 0.18));
  return aim;
}

/**
 * The Accepted passes button in an `inputBar` of height `h`: the wallet, with `label` beside it when
 * given, ringed in `accent` and left of the mode toggle. Returns its box.
 */
export function walletButton(
  page: KitPage,
  bar: Box,
  accent: string,
  o: { label?: string; st?: TextStyle } = {},
): Box {
  const h = bar.h;
  const d = h * 0.72;
  const toggleX = bar.x + bar.w - (h - d) / 2 - d * 1.9;
  const s = d * 0.55;
  const tw = o.label && o.st ? page.pen.measure(o.label, o.st) + pt(4) : 0;
  const w = d + tw;
  const b = { x: toggleX - pt(3) - w, y: bar.y + (h - d) / 2, w, h: d };
  page.rect(b, { fill: WHITE, stroke: accent, w: pt(1.5), r: d * 0.3 });
  page.rect(
    { x: b.x - pt(1.6), y: b.y - pt(1.6), w: w + pt(3.2), h: d + pt(3.2) },
    { stroke: accent, w: pt(0.6), r: d * 0.3 + pt(1.6) },
  );
  page.icon('wallet', b.x + (d - s) / 2, b.y + (d - s) / 2, s, COLORS.ink);
  if (o.label && o.st)
    page.text(o.label, b.x + d - pt(1), b.y + (d - page.pen.lineHeight(o.st)) / 2, o.st);
  page.icon('pointer', b.x + w - s * 0.45, b.y + d * 0.45, s * 0.9, COLORS.ink);
  return b;
}
