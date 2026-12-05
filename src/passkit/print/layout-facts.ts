/**
 * `facts`: label and value boxes in columns, labels above values (02 1.2). An entry of the bound
 * list is `label\nvalue`, or a bare value. Rows that do not fit are dropped, never squeezed.
 */
import type { Rect } from './box.ts';
import type { StockClass } from './check-types.ts';
import { TEXT_RANGE } from './check-types.ts';
import { drawRuledFacts } from './layout-facts-rules.ts';
import {
  boundValue,
  guarded,
  LABEL_GAP,
  LABEL_PT,
  labelRole,
  setLabel,
  setText,
} from './layout-text.ts';
import { type Draw, type FaceCtx, LEADING, PT } from './layout-types.ts';
import { textColour } from './palette.ts';
import type { SceneItem } from './scene.ts';
import type { Binding } from './schema-base.ts';
import type { SlotOf } from './schema-slots.ts';

/** Body size per stock (02 1.1). */
export const BODY_PT: Record<StockClass, number> = { card: 8, strip: 8, half: 10, page: 10 };
const GAP_MM: Record<StockClass, number> = { card: 1.5, strip: 2, half: 3, page: 3 };
const DEFAULT_MAX = 6;
const DEFAULT_COLUMNS = 3;

/** The bound list as strings; a lone string is one entry. */
export function entriesOf(ctx: FaceCtx, bind: Binding | undefined, role: string) {
  const raw = boundValue(ctx, bind ?? { role });
  return typeof raw === 'string' ? [raw] : [...(raw ?? [])];
}

export const drawFacts: Draw = (ctx, p) => {
  const s = p.slot as SlotOf<'facts'>;
  const entries = entriesOf(ctx, s.bind, 'facts')
    .flatMap((e) => {
      const [label, ...rest] = e.includes('\n') ? e.split('\n') : [undefined, e];
      const value = guarded(ctx, s.id, rest.join(' ').trim());
      const head = label === undefined ? undefined : guarded(ctx, s.id, label.trim());
      // A refused label would leave its value under no heading: the entry goes.
      return value && (label === undefined || head) ? [{ label: head, value }] : [];
    })
    .slice(0, s.max ?? DEFAULT_MAX);
  if (entries.length === 0) return undefined;
  const gap = GAP_MM[ctx.stock];
  if (s.rules) return drawRuledFacts(ctx, p.rect, s, entries, gap, s.size ?? BODY_PT[ctx.stock]);
  const cols = Math.max(1, Math.min(s.columns ?? DEFAULT_COLUMNS, entries.length));
  const cw = (p.rect.w - gap * (cols - 1)) / cols;
  const pt = s.size ?? BODY_PT[ctx.stock];
  const labelMm = LABEL_PT[ctx.stock] * PT;
  const cellH = labelMm + LABEL_GAP[ctx.stock] + pt * PT * LEADING;
  const items: SceneItem[] = [];
  let used = 0;
  for (const [i, e] of entries.entries()) {
    const row = Math.floor(i / cols);
    const top = row * (cellH + gap);
    if (top + cellH > p.rect.h + 1e-6) break;
    const x = p.rect.x + (i % cols) * (cw + gap);
    const y = p.rect.y + top;
    let vy = y;
    if (e.label) {
      const set = setLabel(ctx, e.label, { x, y, w: cw, h: cellH });
      if (set) {
        items.push(...set.items);
        vy += labelMm + LABEL_GAP[ctx.stock];
      }
    }
    const rect: Rect = { x, y: vy, w: cw, h: y + cellH - vy };
    const role = labelRole(ctx, rect) === 'fg' ? 'fg' : 'ink';
    const set = setText({
      key: 'medium',
      text: e.value,
      rect,
      size: [pt, Math.min(pt, TEXT_RANGE[ctx.stock].min)],
      lines: 1,
      colour: (n) => textColour(ctx.palette, role, n),
    });
    if (set) {
      ctx.lossy(set.lossy);
      items.push(...set.items);
    }
    used = top + cellH;
  }
  return items.length ? { items, h: used } : undefined;
};
