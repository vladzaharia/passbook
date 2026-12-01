/** `seat`: the large boxes for section, row and seat, each outlined in ink with its label above (02 1.9). */
import { TEXT_RANGE } from './check-types.ts';
import { boundValue, copyOf, guarded, LABEL_PT, setText } from './layout-text.ts';
import { type Draw, PT } from './layout-types.ts';
import { INK, textColour } from './palette.ts';
import type { SceneItem } from './scene.ts';
import type { SlotOf } from './schema-slots.ts';

const VALUE_PT = { card: 17, strip: 22, half: 30, page: 30 } as const;
const GAP_MM = { card: 1.5, strip: 2, half: 3, page: 3 } as const;
const OUTLINE = 0.4;
const RADIUS = 1;
const PAD = 1;

export const drawSeat: Draw = (ctx, p) => {
  const s = p.slot as SlotOf<'seat'>;
  const boxes = s.parts.flatMap((part) => {
    const raw = boundValue(ctx, { role: part });
    const value = guarded(ctx, s.id, typeof raw === 'string' ? raw : raw?.join(' '));
    const label = guarded(ctx, s.id, copyOf(ctx, part));
    return value && label ? [{ label, value }] : [];
  });
  if (boxes.length === 0) return undefined;
  const gap = GAP_MM[ctx.stock];
  const bw = (p.rect.w - gap * (boxes.length - 1)) / boxes.length;
  const pt = s.size ?? VALUE_PT[ctx.stock];
  const labelPt = LABEL_PT[ctx.stock];
  const items: SceneItem[] = [];
  for (const [i, b] of boxes.entries()) {
    const x = p.rect.x + i * (bw + gap);
    items.push({
      type: 'rect',
      x,
      y: p.rect.y,
      w: bw,
      h: p.rect.h,
      fill: ctx.palette.paper,
      radius: RADIUS,
      stroke: { width: OUTLINE, role: INK },
    });
    const inner = { x: x + PAD, w: bw - 2 * PAD };
    const label = setText({
      key: 'bold',
      text: b.label.toUpperCase(),
      rect: { ...inner, y: p.rect.y + PAD, h: labelPt * PT * 1.5 },
      size: [labelPt, labelPt],
      lines: 1,
      ls: 0.08,
      align: 'center',
      colour: (n) => textColour(ctx.palette, 'accent', n),
    });
    const top = p.rect.y + PAD + (label ? labelPt * PT * 1.5 : 0);
    const value = setText({
      key: 'bold',
      text: b.value,
      rect: { ...inner, y: top, h: p.rect.y + p.rect.h - PAD - top },
      size: [pt, TEXT_RANGE[ctx.stock].min],
      lines: 1,
      align: 'center',
      valign: 'middle',
      colour: () => INK,
    });
    if (label) items.push(...label.items);
    if (value) {
      ctx.lossy(value.lossy);
      items.push(...value.items);
    }
  }
  return { items, h: p.rect.h };
};
