/** `credit`: "Powered by", the PassBook mark and the name on one line, or the mark alone, in ink; plain text where no mark is asked for. */
import { PASSBOOK_MARK as M } from '../../shared/passbook-mark.ts';
import { TEXT_RANGE } from './check-types.ts';
import { foot } from './layout-foot.ts';
import { guarded } from './layout-text.ts';
import { ASCENT, type Draw, type FaceCtx, PT } from './layout-types.ts';
import { fontRuns, textWidth } from './measure.ts';
import type { SceneItem, SceneText } from './scene.ts';
import type { SlotOf } from './schema-slots.ts';

/** The mark's side and the space around it, as multiples of the text size. */
const SIDE = M.side;
const GAP = 0.45;
/** The mark's ink rises this far above the baseline, and its foot falls `M.drop` below it. */
const RISE = SIDE - M.drop - (M.inkTop * SIDE) / M.viewBox;

/** The smallest mark side, in mm, worth drawing. */
const MIN_SIDE = 1.5;

const num = (n: number) => Number(n.toFixed(4));

/** The shared mark as three paths with its right edge at `right` and its foot `M.drop` below `baseline`. */
function markItems(right: number, baseline: number, mm: number, ink: string): SceneItem[] {
  const side = mm * SIDE;
  const k = side / M.viewBox;
  const box = { x: right - side, y: baseline + mm * M.drop - side, w: side, h: side };
  const u = (...v: number[]) => v.map((n) => num(n * k)).join(' ');
  const passes = M.passes.map(([x1, y1, x2, y2]) => `M${u(x1, y1)}L${u(x2, y2)}`).join('');
  const { x, y, w, h, r } = M.pocket;
  const arc = (to: [number, number]) => `A${u(r, r)} 0 0 1 ${u(...to)}`;
  const pocket = `M${u(x, y + r)}${arc([x + r, y])}H${num((x + w - r) * k)}${arc([x + w, y + r])}V${num((y + h - r) * k)}${arc([x + w - r, y + h])}H${num((x + r) * k)}${arc([x, y + h - r])}Z`;
  const { from, via, to } = M.smile;
  const smile = `M${u(...from)}Q${u(...via)} ${u(...to)}`;
  const eye = ({ cx, cy, r: er }: (typeof M.eyes)[number]) =>
    `M${u(cx - er, cy)}a${u(er, er)} 0 1 0 ${u(2 * er, 0)}a${u(er, er)} 0 1 0 ${u(-2 * er, 0)}Z`;
  return [
    { type: 'path', ...box, d: passes, stroke: { width: num(M.passWidth * k), role: ink } },
    { type: 'path', ...box, d: pocket, stroke: { width: num(M.pocketWidth * k), role: ink } },
    { type: 'path', ...box, d: M.eyes.map(eye).join(''), fill: ink },
    { type: 'path', ...box, d: smile, stroke: { width: num(M.smile.width * k), role: ink } },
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
  // The mark's ink stands `RISE` above the baseline, `ASCENT` of the size below the row's top.
  const rises = (pt: number) => (RISE - ASCENT) * pt * PT + pt * PT > p.rect.h;
  // Fitting at the smallest size: drop "Powered by" first, then the name, and keep the mark.
  const all = [before, name].filter((w): w is string => Boolean(w));
  const tries = [all, ...(all.length > 1 ? [all.slice(1)] : []), []];
  let pt = s.size;
  let drawn = tries[tries.length - 1] as string[];
  for (const words of tries) {
    pt = s.size;
    while (pt > floor && (width(pt, words) > p.rect.w || rises(pt))) pt = Math.max(floor, pt - 0.5);
    if (width(pt, words) <= p.rect.w) {
      drawn = words;
      break;
    }
  }
  const fits = width(pt, drawn) <= p.rect.w && !rises(pt);
  ctx.lossy(drawn.length < all.length || pt < s.size || !fits);
  let mm = pt * PT;
  if (!fits) {
    // Not even the mark fits at the floor: scale it into the rect, or draw nothing below a legible side.
    const side = Math.min(p.rect.w, p.rect.h);
    if (side < MIN_SIDE) return { items: [], h: 0 };
    mm = side / SIDE;
    const items = markItems(p.rect.x + p.rect.w, p.rect.y + p.rect.h - mm * M.drop, mm, ink);
    return { items, h: side };
  }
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
  // The mark stands above the row of type: the block reaches up to its top.
  return { items, h: Math.max(mm, (RISE - ASCENT + 1) * mm) };
};
