/** `buddy`: the PassBook cameo (shared/paper-buddy.ts geometry) as scene items, so both pens draw it. */
import {
  BUDDY_LINE,
  BUDDY_MM,
  BUDDY_POSES,
  BUDDY_RATIO,
  type BuddyPose,
  buddyPalette,
  BUDDY_PATHS as P,
} from '../../shared/paper-buddy.ts';
import type { Draw } from './layout-types.ts';
import type { SceneItem } from './scene.ts';
import type { SlotOf } from './schema-slots.ts';

const TINT = '#CFE8E5';
const TOP = 4;
/** Mark stroke widths in art units (the product's 2.2 and 2.6). */
const MARK = 2.2;
const CHECK = 2.6;

const channel = (hex: string, i: number) => Number.parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16);
/** `hex` moved `t` of the way to `to`: the product's translucent white and the 70% stitch, as a solid. */
function mix(hex: string, t: number, to = '#ffffff'): string {
  const out = [0, 1, 2].map((i) =>
    Math.round(channel(hex, i) * (1 - t) + channel(to, i) * t)
      .toString(16)
      .padStart(2, '0'),
  );
  return `#${out.join('')}`;
}

const isPose = (v: string | undefined): v is BuddyPose =>
  v === 'wave' || v === 'happy' || v === 'coupon' || v === 'ready';

export const drawBuddy: Draw = (ctx, p) => {
  const s = p.slot as SlotOf<'buddy'>;
  const w = Math.min(BUDDY_MM.max, p.rect.w, p.rect.h / BUDDY_RATIO);
  if (w < BUDDY_MM.min) return undefined;
  const pose: BuddyPose = isPose(s.pose) ? s.pose : 'wave';
  const pp = BUDDY_POSES[pose];
  const c = buddyPalette(ctx.mono);
  const k = w / 96;
  const x0 = p.rect.x + (p.rect.w - w) / 2;
  const y0 = p.rect.y + TOP * k;
  const line = BUDDY_LINE * k;
  const scale = (d: string) => d.replace(/-?\d*\.?\d+/g, (n) => String(Number(n) * k));
  const at = (x: number, y: number) => ({ x: x0 + x * k, y: y0 + y * k });
  const rect = (
    x: number,
    y: number,
    rw: number,
    rh: number,
    r: number,
    fill: string,
    stroke?: string,
    lw = line,
  ): SceneItem => ({
    type: 'rect',
    ...at(x, y),
    w: rw * k,
    h: rh * k,
    radius: r * k,
    fill,
    ...(stroke ? { stroke: { width: lw, role: stroke } } : {}),
  });
  const drawn = (d: string, colour: string, lw = line, ox = x0, oy = y0): SceneItem => ({
    type: 'path',
    x: ox,
    y: oy,
    w: w,
    h: w * BUDDY_RATIO,
    d,
    stroke: { width: lw, role: colour },
  });
  const stroke = (d: string, colour: string, lw = line, ox = x0, oy = y0) =>
    drawn(scale(d), colour, lw, ox, oy);
  // Arcs keep their flags, so circles and corners are written in mm directly.
  const ring = (cx: number, cy: number, r: number) =>
    `M${(cx - r) * k} ${cy * k}a${r * k} ${r * k} 0 1 0 ${2 * r * k} 0a${r * k} ${r * k} 0 1 0 ${-2 * r * k} 0`;
  const corner = (x1: number, y1: number, x2: number, y2: number, r: number) =>
    `M${x1 * k} ${y1 * k}a${r * k} ${r * k} 0 0 1 ${(x2 - x1) * k} ${(y2 - y1) * k}`;
  // The stitch: a dashed line round the body, as the product draws it, at 70% over white.
  const stitchColour = ctx.mono ? c.line : mix(c.line, 0.3);
  const stitch = (): SceneItem[] => {
    const dash: [number, number] = [2 * k, 2.5 * k];
    const edge = (x1: number, y1: number, x2: number, y2: number): SceneItem => ({
      type: 'line',
      x1: at(x1, y1).x,
      y1: at(x1, y1).y,
      x2: at(x2, y2).x,
      y2: at(x2, y2).y,
      color: stitchColour,
      width: line * 0.8,
      dash,
    });
    const arcs = [
      corner(20, 40, 26, 34, 6),
      corner(70, 34, 76, 40, 6),
      corner(76, 56, 70, 62, 6),
      corner(26, 62, 20, 56, 6),
    ].map((d) => drawn(d, stitchColour, line * 0.8));
    return [
      edge(26, 34, 70, 34),
      edge(76, 40, 76, 56),
      edge(70, 62, 26, 62),
      edge(20, 56, 20, 40),
      ...arcs,
    ];
  };
  // A pass fanned out from the body's lower middle (48, 64); the top pass also carries its mark.
  const pass = (deg: number, fill: string, lift = 0, mark = false): SceneItem => {
    const ox = -48 * k;
    const oy = (-64 - lift) * k;
    const marks: SceneItem[] = [];
    if (c.highlight !== 'none')
      marks.push(stroke(P.highlight, mix(fill, 0.55, '#ffffff'), line, ox, oy));
    if (mark && pose === 'coupon')
      marks.push(
        stroke(P.percent[0], c.mark, MARK * k, ox, oy),
        drawn(ring(44.5, 18.5, 2.2), c.mark, MARK * k, ox, oy),
        drawn(ring(51.5, 27.5, 2.2), c.mark, MARK * k, ox, oy),
      );
    if (mark && pose === 'ready') marks.push(stroke(P.check, c.mark, CHECK * k, ox, oy));
    return {
      type: 'group',
      ...at(48, 64),
      rotate: deg,
      items: [
        {
          type: 'rect',
          x: -11 * k,
          y: (-55 - lift) * k,
          w: 22 * k,
          h: 31 * k,
          radius: 3 * k,
          fill,
          stroke: { width: line, role: c.line },
        },
        ...marks,
      ],
    };
  };
  const eyes = (dx: number, dy: number): SceneItem[] =>
    pp.joy
      ? [stroke(P.joy, c.face)].map((i) => ({ ...i, x: x0 + dx * k, y: y0 - dy * k }))
      : [43.5, 52.5].map((cx) => rect(cx - 1.7 + dx, 43.5 - 2.1 - dy, 3.4, 4.2, 1.7, c.face));
  const items: SceneItem[] = [
    rect(35, 60, 5, 13, 2, c.body, c.line),
    rect(56, 60, 5, 13, 2, c.body, c.line),
    pass(pp.wave ? -52 : -18, c.passes[0]),
    pass(18, c.passes[2]),
    pass(0, c.passes[1], pp.lift, true),
    rect(16, 30, 64, 36, 9, c.body, c.line),
    ...stitch(),
    rect(36, 37, 24, 16, 7, ctx.mono ? c.body : TINT, c.screen),
    ...eyes(pp.wave ? -1.6 : 0, pp.wave ? 1.4 : 0),
    stroke(pp.bigSmile ? P.bigSmile : P.smile, c.face),
  ];
  return { items: [{ type: 'group', x: 0, y: 0, items }], h: w * BUDDY_RATIO };
};
