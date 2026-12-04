/** The `gauge` slot (01 2.6.2): a fixed span between two time roles on a fixed scale (a 12-hour clock or a month's days). It reads no `issued` and no clock. */
import type { Rect } from './box.ts';
import { type GaugeSpans, gaugeSpans } from './layout-gauge-scale.ts';
import { derivedMono } from './layout-media.ts';
import { mix } from './layout-motif.ts';
import type { Draw, FaceCtx } from './layout-types.ts';
import { cardFill, INK, PAPER } from './palette.ts';
import type { SceneItem } from './scene.ts';
import type { SlotOf } from './schema-slots.ts';

const TICK_LINE = 0.25;
const MONO_TRACK = 0.3;
const MONO_BAR_LINE = 0.4;
const TRACK_KEEP = 0.2;

const n3 = (n: number) => String(Math.round(n * 1000) / 1000);

/** A clockwise arc from twelve o'clock between two fractions of a turn; a full turn is two half arcs. */
function arc(cx: number, cy: number, r: number, a: number, b: number): string {
  const at = (f: number) => {
    const t = 2 * Math.PI * f;
    return `${n3(cx + r * Math.sin(t))} ${n3(cy - r * Math.cos(t))}`;
  };
  const start = a === 0 ? `${n3(cx)} ${n3(cy - r)}` : at(a);
  const top = `M ${start}`;
  if (b - a >= 0.9999)
    return `${top} A ${n3(r)} ${n3(r)} 0 1 1 ${n3(cx)} ${n3(cy + r)} A ${n3(r)} ${n3(r)} 0 1 1 ${n3(cx)} ${n3(cy - r)}`;
  return `${top} A ${n3(r)} ${n3(r)} 0 ${b - a > 0.5 ? 1 : 0} 1 ${at(b)}`;
}

/** The unfilled track: the design's colour, or the fill mixed into the ground, never below the card floor. */
const trackFill = (ctx: FaceCtx, s: SlotOf<'gauge'>, colour: string): string =>
  cardFill(s.track ? ctx.palette[s.track] : mix(colour, ctx.palette.bg, TRACK_KEEP), ctx.card);

/** Month scales mark their day cells unless the design says otherwise; a clock marks nothing by default. */
const tickCount = (s: SlotOf<'gauge'>, g: GaugeSpans): number =>
  s.ticks ?? (s.scale === 'month' ? g.cells : 0);

function ring(
  ctx: FaceCtx,
  s: SlotOf<'gauge'>,
  box: Rect,
  g: GaugeSpans,
  mono: boolean,
): SceneItem[] {
  const ticks = tickCount(s, g);
  const side = Math.min(box.w, box.h);
  const tick = ticks ? Math.min(1.2, side * 0.06) : 0;
  const width = s.width ?? side * 0.12;
  const r = side / 2 - tick - (tick ? 0.3 : 0) - width / 2;
  if (r <= 0) return [];
  const [c, x, y] = [side / 2, box.x + (box.w - side) / 2, box.y + (box.h - side) / 2];
  const frame = { x, y, w: side, h: side };
  const colour = mono ? INK : cardFill(ctx.palette[s.role], ctx.card);
  const track = mono
    ? { width: MONO_TRACK, role: INK }
    : { width, role: trackFill(ctx, s, colour) };
  const items: SceneItem[] = [{ type: 'path', ...frame, d: arc(c, c, r, 0, 1), stroke: track }];
  for (const [a, b] of g.spans)
    items.push({ type: 'path', ...frame, d: arc(c, c, r, a, b), stroke: { width, role: colour } });
  if (ticks) {
    const o = side / 2;
    const d = Array.from({ length: ticks }, (_, i) => {
      const a = (2 * Math.PI * i) / ticks;
      const [sin, cos] = [Math.sin(a), Math.cos(a)];
      const [r0, r1] = [o - tick, o];
      return `M ${n3(c + r0 * sin)} ${n3(c - r0 * cos)} L ${n3(c + r1 * sin)} ${n3(c - r1 * cos)}`;
    }).join(' ');
    items.push({ type: 'path', ...frame, d, stroke: { width: TICK_LINE, role: colour } });
  }
  return items;
}

function bar(
  ctx: FaceCtx,
  s: SlotOf<'gauge'>,
  box: Rect,
  g: GaugeSpans,
  mono: boolean,
): SceneItem[] {
  const ticks = tickCount(s, g);
  const tick = ticks ? Math.min(1.2, box.h * 0.3) : 0;
  const h = Math.min(s.width ?? 3, box.h - tick);
  if (h <= 0) return [];
  const y = box.y + (box.h - h - tick) / 2;
  const colour = mono ? INK : cardFill(ctx.palette[s.role], ctx.card);
  const radius = h / 2;
  const items: SceneItem[] = [
    mono
      ? {
          type: 'rect',
          x: box.x,
          y,
          w: box.w,
          h,
          fill: PAPER,
          radius,
          stroke: { width: MONO_BAR_LINE, role: INK },
        }
      : {
          type: 'rect',
          x: box.x,
          y,
          w: box.w,
          h,
          radius,
          fill: trackFill(ctx, s, colour),
        },
  ];
  for (const [a, b] of g.spans) {
    const w = Math.max((b - a) * box.w, h);
    items.push({
      type: 'rect',
      x: box.x + Math.min(a * box.w, box.w - w),
      y,
      w,
      h,
      radius,
      fill: colour,
    });
  }
  if (ticks) {
    const d = Array.from({ length: ticks + 1 }, (_, i) => {
      const x = (box.w * i) / ticks;
      return `M ${n3(x)} ${n3(h + 0.3)} L ${n3(x)} ${n3(h + 0.3 + tick)}`;
    }).join(' ');
    items.push({
      type: 'path',
      x: box.x,
      y,
      w: box.w,
      h: h + tick,
      d,
      stroke: { width: TICK_LINE, role: colour },
    });
  }
  return items;
}

export const drawGauge: Draw = (ctx, p) => {
  const s = p.slot as SlotOf<'gauge'>;
  const { times, zone, dateOnly } = ctx.input.content;
  const g = gaugeSpans(s.scale, times?.[s.from], times?.[s.to], zone, {
    from: dateOnly?.includes(s.from) === true,
    to: dateOnly?.includes(s.to) === true,
  });
  if (!g) return undefined;
  const mono = derivedMono(ctx);
  const items = s.shape === 'ring' ? ring(ctx, s, p.rect, g, mono) : bar(ctx, s, p.rect, g, mono);
  return items.length ? { items, h: p.rect.h } : undefined;
};
