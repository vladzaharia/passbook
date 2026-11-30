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
  const stroke = (d: string, colour: string, lw = line): SceneItem => ({
    type: 'path',
    x: x0,
    y: y0,
    w: w,
    h: w * BUDDY_RATIO,
    d: scale(d),
    stroke: { width: lw, role: colour },
  });
  // A pass fanned out from the body's lower middle (48, 64).
  const pass = (deg: number, fill: string, lift = 0): SceneItem => ({
    type: 'group',
    ...at(48, 64),
    rotate: deg,
    items: [
      {
        type: 'rect',
        x: -8 * k,
        y: (-55 - lift) * k,
        w: 16 * k,
        h: 31 * k,
        radius: 3 * k,
        fill,
        stroke: { width: line, role: c.line },
      },
    ],
  });
  const eyes = (dx: number, dy: number): SceneItem[] =>
    pp.joy
      ? [stroke(P.joy, c.face)].map((i) => ({ ...i, x: x0 + dx * k, y: y0 - dy * k }))
      : [43.5, 52.5].map((cx) => rect(cx - 1.7 + dx, 43.5 - 2.1 - dy, 3.4, 4.2, 1.7, c.face));
  const items: SceneItem[] = [
    rect(35, 60, 5, 13, 2, c.body, c.line),
    rect(56, 60, 5, 13, 2, c.body, c.line),
    pass(pp.wave ? -52 : -18, c.passes[0]),
    pass(18, c.passes[2]),
    pass(0, c.passes[1], pp.lift),
    rect(16, 30, 64, 36, 9, c.body, c.line),
    rect(36, 37, 24, 16, 7, ctx.mono ? c.body : TINT, c.screen),
    ...eyes(pp.wave ? -1.6 : 0, pp.wave ? 1.4 : 0),
    stroke(pp.bigSmile ? P.bigSmile : P.smile, c.face),
  ];
  return { items: [{ type: 'group', x: 0, y: 0, items }], h: w * BUDDY_RATIO };
};
