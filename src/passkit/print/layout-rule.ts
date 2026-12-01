/** `rule`: a solid line along the middle of its box (02 1.10). */
import type { Draw } from './layout-types.ts';
import type { SlotOf } from './schema-slots.ts';

export const drawRule: Draw = (ctx, p) => {
  const s = p.slot as SlotOf<'rule'>;
  const { x, y, w, h } = p.rect;
  const color = ctx.palette[s.role];
  const line =
    s.dir === 'h'
      ? { x1: x, y1: y + h / 2, x2: x + w, y2: y + h / 2 }
      : { x1: x + w / 2, y1: y, x2: x + w / 2, y2: y + h };
  return { items: [{ type: 'line', ...line, color, width: s.weight }], h };
};
