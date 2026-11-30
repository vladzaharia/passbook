/** `meta` (print number and issue time) and `credit` (the plan's mark), in ink (02 1.6). */
import { PAPER_COPY, PRINT_LABELS } from '../../shared/copy/print.ts';
import { paperDate } from '../template/paper-format.ts';
import { TEXT_RANGE } from './check-types.ts';
import { copyOf, guarded, setText } from './layout-text.ts';
import type { Draw, FaceCtx } from './layout-types.ts';
import type { SlotOf } from './schema-slots.ts';

/** Strips shorter than this have no room for the meta line. */
const META_MIN_STRIP_MM = 60;

/** The meta line: the date alone on card; on paper the full stamp and the reprint note. */
export function metaText(ctx: FaceCtx): string | undefined {
  const issued = ctx.input.issued;
  if (!issued || ctx.face === 'solo') return undefined;
  if (ctx.stock === 'strip' && ctx.page.h < META_MIN_STRIP_MM) return undefined;
  const stamp = paperDate(issued.at, issued.zone, 'stamp');
  if (!stamp) return undefined;
  if (ctx.card) return PAPER_COPY.issued(issued.n, stamp.split(',')[0] ?? stamp);
  const reprint = copyOf(ctx, 'reprint') ?? PRINT_LABELS.reprint;
  return `${PAPER_COPY.issued(issued.n, stamp)} · ${reprint}`;
}

const foot = (
  ctx: FaceCtx,
  id: string,
  rect: { x: number; y: number; w: number; h: number },
  text: string | undefined,
  size: number,
  align: 'left' | 'right',
) => {
  const value = guarded(ctx, id, text);
  if (!value) return undefined;
  const floor = Math.min(size, TEXT_RANGE[ctx.stock].min);
  const set = setText({
    key: 'regular',
    text: value,
    rect,
    size: [size, floor],
    lines: 1,
    align,
    valign: 'bottom',
    colour: () => ctx.palette.ink,
  });
  if (!set) return undefined;
  ctx.lossy(set.lossy);
  return { items: set.items, h: set.h };
};

export const drawMeta: Draw = (ctx, p) => {
  const s = p.slot as SlotOf<'meta'>;
  return foot(ctx, s.id, p.rect, metaText(ctx), s.size, 'left');
};

export const drawCredit: Draw = (ctx, p) => {
  const s = p.slot as SlotOf<'credit'>;
  return foot(ctx, s.id, p.rect, ctx.input.credit, s.size, 'right');
};
