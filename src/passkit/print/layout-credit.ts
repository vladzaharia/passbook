/** `credit`: "Powered by", the PassBook mark and the name on one line, or the mark alone, in ink; plain text where no mark is asked for. */
import { TEXT_RANGE } from './check-types.ts';
import { foot } from './layout-foot.ts';
import { guarded } from './layout-text.ts';
import { ASCENT, type Draw, type FaceCtx, PT } from './layout-types.ts';
import { fontRuns, textWidth } from './measure.ts';
import type { SceneItem, SceneText } from './scene.ts';
import type { SlotOf } from './schema-slots.ts';

/** The mark's side and the space around it, as multiples of the text size. */
const SIDE = 1.6;
const GAP = 0.45;
/** The pocket's foot sits this far below the baseline (the face lines up with the type's middle). */
const DROP = 0.12;

const num = (n: number) => Number(n.toFixed(4));

/** The mark (web `BrandMark`, 20 x 20) as three paths with its right edge at `right` and foot on `baseline`. */
function markItems(right: number, baseline: number, mm: number, ink: string): SceneItem[] {
  const side = mm * SIDE;
  const k = side / 20;
  const box = { x: right - side, y: baseline - side + k + mm * DROP, w: side, h: side };
  const u = (...v: number[]) => v.map((n) => num(n * k)).join(' ');
  const passes = [5.5, 10, 14.5].map((x) => `M${u(x, 1.5)}V${num(7 * k)}`).join('');
  const pocket = `M${u(4.5, 7)}H${num(15.5 * k)}A${u(3.5, 3.5)} 0 0 1 ${u(19, 10.5)}V${num(15.5 * k)}A${u(3.5, 3.5)} 0 0 1 ${u(15.5, 19)}H${num(4.5 * k)}A${u(3.5, 3.5)} 0 0 1 ${u(1, 15.5)}V${num(10.5 * k)}A${u(3.5, 3.5)} 0 0 1 ${u(4.5, 7)}ZM${u(8, 15.25)}q${u(2, 1.5)} ${u(4, 0)}`;
  const eye = (cx: number) =>
    `M${u(cx - 1.5, 12.5)}a${u(1.5, 1.5)} 0 1 0 ${u(3, 0)}a${u(1.5, 1.5)} 0 1 0 ${u(-3, 0)}Z`;
  return [
    { type: 'path', ...box, d: passes, stroke: { width: num(1.4 * k), role: ink } },
    { type: 'path', ...box, d: pocket, stroke: { width: num(2 * k), role: ink } },
    { type: 'path', ...box, d: eye(7) + eye(13), fill: ink },
  ];
}

const textItem = (
  text: string,
  x: number,
  baseline: number,
  mm: number,
  ink: string,
): SceneText => {
  const { runs } = fontRuns('regular', text);
  return {
    type: 'text',
    x,
    baseline,
    width: textWidth(runs, mm),
    size: mm,
    color: ink,
    letterSpacing: 0,
    runs,
  };
};

export const drawCredit: Draw = (ctx: FaceCtx, p) => {
  const s = p.slot as SlotOf<'credit'>;
  if (!ctx.input.creditMark) return foot(ctx, s.id, p.rect, ctx.input.credit, s.size, 'right');
  const before = guarded(ctx, s.id, ctx.input.credit)?.trim();
  const name = guarded(ctx, s.id, ctx.input.creditName)?.trim();
  const ink = ctx.palette.ink;
  const floor = Math.min(s.size, TEXT_RANGE[ctx.stock].min);
  const width = (pt: number, words: string[]) => {
    const mm = pt * PT;
    const text = words.reduce((n, w) => n + textWidth(fontRuns('regular', w).runs, mm), 0);
    return mm * SIDE + words.length * mm * GAP + text;
  };
  // Fitting at the smallest size: drop "Powered by" first, then the name, and keep the mark.
  const all = [before, name].filter((w): w is string => Boolean(w));
  const tries = [all, ...(all.length > 1 ? [all.slice(1)] : []), []];
  let pt = s.size;
  let drawn = tries[tries.length - 1] as string[];
  for (const words of tries) {
    pt = s.size;
    while (pt > floor && width(pt, words) > p.rect.w) pt = Math.max(floor, pt - 0.5);
    if (width(pt, words) <= p.rect.w) {
      drawn = words;
      break;
    }
  }
  const mm = pt * PT;
  const baseline = p.rect.y + p.rect.h - mm + ASCENT * mm;
  const items: SceneItem[] = [];
  let x = p.rect.x + p.rect.w;
  if (name && drawn.includes(name)) {
    x -= textWidth(fontRuns('regular', name as string).runs, mm);
    items.push(textItem(name as string, x, baseline, mm, ink));
    x -= mm * GAP;
  }
  items.push(...markItems(x, baseline, mm, ink));
  x -= mm * SIDE;
  if (before && drawn.includes(before)) {
    x -= mm * GAP + textWidth(fontRuns('regular', before as string).runs, mm);
    items.push(textItem(before as string, x, baseline, mm, ink));
  }
  return { items, h: mm };
};
