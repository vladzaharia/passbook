/**
 * `chips`: short tokens in boxes, flowing left to right and wrapping inside the slot's box. With
 * `state` each chip takes its state from the role (a day rail strikes the days outside the
 * validity); a chip a state leaves unstyled keeps the plain outline. Chips that do not fit are dropped.
 */
import { TEXT_RANGE } from './check-types.ts';
import { entriesOf } from './layout-facts.ts';
import { type CellStyle, cellItems, cellStates } from './layout-state.ts';
import { guarded, setText } from './layout-text.ts';
import { type Draw, LEADING, PT } from './layout-types.ts';
import { fontRuns, textWidth } from './measure.ts';
import { textColour } from './palette.ts';
import type { SceneItem } from './scene.ts';
import type { SlotOf } from './schema-slots.ts';

const PAD_X = 1.5;
const PAD_Y = 0.6;
const GAP = 1;
const RADIUS = 1;
const DEFAULT_PT = 7;
const PLAIN: CellStyle = { stroke: 'ink' };

export const drawChips: Draw = (ctx, p) => {
  const s = p.slot as SlotOf<'chips'>;
  const labels = entriesOf(ctx, s.bind, 'chips')
    .slice(0, s.max)
    .map((e) => guarded(ctx, s.id, e.trim()));
  const shown = labels.flatMap((text, i) => (text ? [{ text, i }] : []));
  if (shown.length === 0) return undefined;
  const states = cellStates(ctx, s.state, labels.length);
  const pt = Math.max(s.size ?? DEFAULT_PT, TEXT_RANGE[ctx.stock].min);
  const mm = pt * PT;
  const h = mm * LEADING + 2 * PAD_Y;
  const items: SceneItem[] = [];
  let x = 0;
  let y = 0;
  let used = 0;
  for (const { text, i } of shown) {
    const { runs, lossy } = fontRuns('medium', text);
    const w = Math.min(textWidth(runs, mm) + 2 * PAD_X, p.rect.w);
    if (x > 0 && x + w > p.rect.w + 1e-6) {
      x = 0;
      y += h + GAP;
    }
    if (y + h > p.rect.h + 1e-6) break;
    const rect = { x: p.rect.x + x, y: p.rect.y + y, w, h };
    const state = states[i] ?? 'on';
    const style = s.state?.styles[state] ?? PLAIN;
    items.push(...cellItems(ctx, rect, state, s.state?.styles, PLAIN, RADIUS));
    const dark = style.fill === 'bg' || style.fill === 'accent' || style.fill === 'ink';
    const set = setText({
      key: 'medium',
      text,
      rect: { x: rect.x + PAD_X, y: rect.y, w: w - 2 * PAD_X, h },
      size: [pt, pt],
      lines: 1,
      align: 'center',
      valign: 'middle',
      colour: (n) => textColour(ctx.palette, dark ? 'fg' : 'ink', n),
    });
    if (set) {
      ctx.lossy(lossy);
      items.push(...set.items);
    }
    x += w + GAP;
    used = y + h;
  }
  return items.length ? { items, h: used } : undefined;
};
