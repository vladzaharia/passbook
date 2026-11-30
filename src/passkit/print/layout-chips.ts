/**
 * `chips`: short tokens in boxes, flowing left to right and wrapping inside the slot's box. With
 * `state` each chip takes its state from the role (a day rail strikes the days outside the
 * validity); a chip a state leaves unstyled keeps the plain outline. Chips that do not fit are dropped.
 */
import { TEXT_RANGE } from './check-types.ts';
import { entriesOf } from './layout-facts.ts';
import { type CellStyle, cellItems, cellStates, heading, type StyleMap } from './layout-state.ts';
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

/** Mono: a fill becomes white with an outline, so the text on it stays ink (02 1.7). */
const outlined = (styles: StyleMap | undefined): StyleMap | undefined =>
  styles &&
  (Object.fromEntries(
    Object.entries(styles).map(([k, { fill, ...v }]) => [
      k,
      fill ? { ...v, stroke: v.stroke ?? 'ink' } : v,
    ]),
  ) as StyleMap);

export const drawChips: Draw = (ctx, p) => {
  const s = p.slot as SlotOf<'chips'>;
  const head = heading(ctx, s, p.rect);
  if (head.blank) return undefined;
  const rect0 = head.rect;
  const styles = ctx.mono ? outlined(s.state?.styles) : s.state?.styles;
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
    const w = Math.min(textWidth(runs, mm) + 2 * PAD_X, rect0.w);
    if (x > 0 && x + w > rect0.w + 1e-6) {
      x = 0;
      y += h + GAP;
    }
    if (y + h > rect0.h + 1e-6) break;
    const rect = { x: rect0.x + x, y: rect0.y + y, w, h };
    const state = states[i] ?? 'on';
    const style = styles?.[state] ?? PLAIN;
    items.push(...cellItems(ctx, rect, state, styles, PLAIN, RADIUS));
    const dark =
      !ctx.mono && (style.fill === 'bg' || style.fill === 'accent' || style.fill === 'ink');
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
  return items.length
    ? { items: [...head.items, ...items], h: used + (rect0.y - p.rect.y) }
    : undefined;
};
