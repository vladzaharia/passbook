/**
 * `grid`: cols × rows cells. With no `state` every cell is solid ink. With `state` each cell takes
 * its state from the role (a schedule's week, a count taken at print) and draws the design's style
 * for it; a state with no style draws nothing, so a mask leaves its `off` cells empty. The cell
 * `icon` is a motif, which later packages draw.
 */
import { cellItems, cellStates } from './layout-state.ts';
import type { Draw } from './layout-types.ts';
import type { SlotOf } from './schema-slots.ts';

export const drawGrid: Draw = (ctx, p) => {
  const s = p.slot as SlotOf<'grid'>;
  const gap = s.gap ?? 0;
  const w = (p.rect.w - gap * (s.cols - 1)) / s.cols;
  const h = (p.rect.h - gap * (s.rows - 1)) / s.rows;
  if (w <= 0 || h <= 0) return undefined;
  const states = cellStates(ctx, s.state, s.cols * s.rows);
  const base = s.state ? undefined : { fill: 'ink' as const };
  const items = states.flatMap((state, i) =>
    cellItems(
      ctx,
      {
        x: p.rect.x + (i % s.cols) * (w + gap),
        y: p.rect.y + Math.floor(i / s.cols) * (h + gap),
        w,
        h,
      },
      state,
      s.state?.styles,
      base,
    ),
  );
  return items.length ? { items, h: p.rect.h } : undefined;
};
