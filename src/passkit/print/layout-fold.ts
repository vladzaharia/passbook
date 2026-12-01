/** `fold`: a dashed fold line; a horizontal one carries the word "Fold" with a gap in the line (02 1.10). */
import { PAPER_COPY } from '../../shared/copy/print.ts';
import { copyOf, guarded, setLabel } from './layout-text.ts';
import type { Draw } from './layout-types.ts';
import { INK } from './palette.ts';
import type { SceneItem } from './scene.ts';
import type { SlotOf } from './schema-slots.ts';

const WEIGHT = 0.25;
const DASH: [number, number] = [2, 1.5];
const GREY = '#9CA3B1';
/** Clear space either side of the word. */
const PAD = 1.5;

export const drawFold: Draw = (ctx, p) => {
  const s = p.slot as SlotOf<'fold'>;
  const { x, y, w, h } = p.rect;
  const color = ctx.mono ? INK : GREY;
  const line = (x1: number, y1: number, x2: number, y2: number): SceneItem => ({
    type: 'line',
    x1,
    y1,
    x2,
    y2,
    color,
    width: WEIGHT,
    dash: DASH,
  });
  if (s.dir === 'v') return { items: [line(x + w / 2, y, x + w / 2, y + h)], h };
  const cy = y + h / 2;
  const word = guarded(ctx, s.id, copyOf(ctx, 'fold') ?? PAPER_COPY.fold);
  const set = word ? setLabel(ctx, word, { x, y: cy - h / 2, w, h }, 'center') : undefined;
  const label = set?.items[0];
  if (!set || !label) return { items: [line(x, cy, x + w, cy)], h };
  ctx.lossy(set.lossy);
  // The label sits on the line: its text is centred in the box, so its baseline fixes the gap.
  const shift = cy - (label.baseline - label.size * 0.35);
  const moved = set.items.map((i) => ({ ...i, baseline: i.baseline + shift }));
  const left = label.x - PAD;
  const right = label.x + label.width + PAD;
  return {
    items: [
      line(x, cy, Math.max(x, left), cy),
      line(Math.min(x + w, right), cy, x + w, cy),
      ...moved,
    ],
    h,
  };
};
