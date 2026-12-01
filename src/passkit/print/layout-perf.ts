/** `perf`: a dashed tear line with an optional half-circle notch at each end (02 1.10). */
import type { Draw } from './layout-types.ts';
import { INK } from './palette.ts';
import type { SceneItem } from './scene.ts';
import type { SlotOf } from './schema-slots.ts';

const WEIGHT = 0.35;
const DASH: [number, number] = [1.5, 1];
/** Ink at 50 %; mono stays solid ink, as it never prints a screen. */
const HALF_INK = '#808080';
const NOTCH_R = 1.5;
const NOTCH_EDGE = 0.25;

export const drawPerf: Draw = (ctx, p) => {
  const s = p.slot as SlotOf<'perf'>;
  const { x, y, w, h } = p.rect;
  const horizontal = s.dir === 'h';
  const cx = x + w / 2;
  const cy = y + h / 2;
  const items: SceneItem[] = [
    {
      type: 'line',
      x1: horizontal ? x : cx,
      y1: horizontal ? cy : y,
      x2: horizontal ? x + w : cx,
      y2: horizontal ? cy : y + h,
      color: ctx.mono ? INK : HALF_INK,
      width: WEIGHT,
      dash: DASH,
    },
  ];
  if (s.notch) {
    const edge = { width: NOTCH_EDGE, role: INK };
    const fill = ctx.palette.paper;
    // Each notch is the half disc bulging into the sheet from its end of the line.
    const ends = horizontal
      ? [
          {
            x,
            y: cy - NOTCH_R,
            w: NOTCH_R,
            h: 2 * NOTCH_R,
            d: `M0 0A${NOTCH_R} ${NOTCH_R} 0 0 1 0 ${2 * NOTCH_R}Z`,
          },
          {
            x: x + w - NOTCH_R,
            y: cy - NOTCH_R,
            w: NOTCH_R,
            h: 2 * NOTCH_R,
            d: `M${NOTCH_R} 0A${NOTCH_R} ${NOTCH_R} 0 0 0 ${NOTCH_R} ${2 * NOTCH_R}Z`,
          },
        ]
      : [
          {
            x: cx - NOTCH_R,
            y,
            w: 2 * NOTCH_R,
            h: NOTCH_R,
            d: `M0 0A${NOTCH_R} ${NOTCH_R} 0 0 0 ${2 * NOTCH_R} 0Z`,
          },
          {
            x: cx - NOTCH_R,
            y: y + h - NOTCH_R,
            w: 2 * NOTCH_R,
            h: NOTCH_R,
            d: `M0 ${NOTCH_R}A${NOTCH_R} ${NOTCH_R} 0 0 1 ${2 * NOTCH_R} ${NOTCH_R}Z`,
          },
        ];
    for (const e of ends) items.push({ type: 'path', ...e, fill, stroke: edge });
  }
  return { items, h };
};
