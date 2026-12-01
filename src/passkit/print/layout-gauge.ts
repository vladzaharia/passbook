/** The `gauge` slot (01 2.6.2): a ring or a bar filled by how far the print's issue time is between two time roles. */
import type { Rect } from './box.ts';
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

/** `(at − from) / (to − from)`, held between 0 and 1; undefined when the span is empty or a time is missing. */
export function gaugeFraction(
  from: number | undefined,
  to: number | undefined,
  at: number | undefined,
): number | undefined {
  if (from === undefined || to === undefined || at === undefined) return undefined;
  if (![from, to, at].every(Number.isFinite) || to <= from) return undefined;
  return Math.min(1, Math.max(0, (at - from) / (to - from)));
}

/** A clockwise arc from twelve o'clock; a full turn is two half arcs. */
function arc(cx: number, cy: number, r: number, f: number): string {
  const top = `M ${n3(cx)} ${n3(cy - r)}`;
  if (f >= 0.9999)
    return `${top} A ${n3(r)} ${n3(r)} 0 1 1 ${n3(cx)} ${n3(cy + r)} A ${n3(r)} ${n3(r)} 0 1 1 ${n3(cx)} ${n3(cy - r)}`;
  const t = 2 * Math.PI * f;
  const end = `${n3(cx + r * Math.sin(t))} ${n3(cy - r * Math.cos(t))}`;
  return `${top} A ${n3(r)} ${n3(r)} 0 ${f > 0.5 ? 1 : 0} 1 ${end}`;
}

/** The unfilled track: the design's colour, or the fill mixed into the ground, never below the card floor. */
const trackFill = (ctx: FaceCtx, s: SlotOf<'gauge'>, colour: string): string =>
  cardFill(s.track ? ctx.palette[s.track] : mix(colour, ctx.palette.bg, TRACK_KEEP), ctx.card);

function ring(ctx: FaceCtx, s: SlotOf<'gauge'>, box: Rect, f: number, mono: boolean): SceneItem[] {
  const side = Math.min(box.w, box.h);
  const tick = s.ticks ? Math.min(1.2, side * 0.06) : 0;
  const width = s.width ?? side * 0.12;
  const r = side / 2 - tick - (tick ? 0.3 : 0) - width / 2;
  if (r <= 0) return [];
  const [c, x, y] = [side / 2, box.x + (box.w - side) / 2, box.y + (box.h - side) / 2];
  const frame = { x, y, w: side, h: side };
  const colour = mono ? INK : cardFill(ctx.palette[s.role], ctx.card);
  const track = mono
    ? { width: MONO_TRACK, role: INK }
    : { width, role: trackFill(ctx, s, colour) };
  const items: SceneItem[] = [{ type: 'path', ...frame, d: arc(c, c, r, 1), stroke: track }];
  if (f > 0)
    items.push({ type: 'path', ...frame, d: arc(c, c, r, f), stroke: { width, role: colour } });
  if (s.ticks) {
    const o = side / 2;
    const d = Array.from({ length: s.ticks }, (_, i) => {
      const a = (2 * Math.PI * i) / (s.ticks as number);
      const [sin, cos] = [Math.sin(a), Math.cos(a)];
      const [r0, r1] = [o - tick, o];
      return `M ${n3(c + r0 * sin)} ${n3(c - r0 * cos)} L ${n3(c + r1 * sin)} ${n3(c - r1 * cos)}`;
    }).join(' ');
    items.push({ type: 'path', ...frame, d, stroke: { width: TICK_LINE, role: colour } });
  }
  return items;
}

function bar(ctx: FaceCtx, s: SlotOf<'gauge'>, box: Rect, f: number, mono: boolean): SceneItem[] {
  const tick = s.ticks ? Math.min(1.2, box.h * 0.3) : 0;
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
  if (f > 0) {
    const w = Math.max(f * box.w, h);
    items.push({ type: 'rect', x: box.x, y, w, h, radius, fill: colour });
  }
  if (s.ticks) {
    const d = Array.from({ length: s.ticks + 1 }, (_, i) => {
      const x = (box.w * i) / (s.ticks as number);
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
  const times = ctx.input.content.times;
  const at = ctx.input.issued ? Date.parse(ctx.input.issued.at) : undefined;
  const f = gaugeFraction(times?.[s.from], times?.[s.to], at);
  if (f === undefined) return undefined;
  const mono = derivedMono(ctx);
  const items = s.shape === 'ring' ? ring(ctx, s, p.rect, f, mono) : bar(ctx, s, p.rect, f, mono);
  return items.length ? { items, h: p.rect.h } : undefined;
};
