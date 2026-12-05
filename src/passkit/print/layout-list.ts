/**
 * `list`: a row template repeated over a list role (`sessions`, `stops`, `days`, `items`). An entry
 * is one string; a tab splits it into columns. A cell's `key` is `text` (the whole entry) or
 * `col1`, `col2`, ... Rows past `max` end in "+n more" when the slot asks for it.
 */
import { PAPER_COPY } from '../../shared/copy/print.ts';
import { boxRect, type Rect } from './box.ts';
import { TEXT_RANGE } from './check-types.ts';
import { BODY_PT, entriesOf } from './layout-facts.ts';
import { guarded, setText } from './layout-text.ts';
import type { Draw, FaceCtx } from './layout-types.ts';
import { textColour } from './palette.ts';
import type { SceneItem } from './scene.ts';
import type { SlotOf } from './schema-slots.ts';

type Cell = SlotOf<'list'>['row'][number];

const cellText = (key: string, entry: string): string | undefined => {
  if (key === 'text') return entry.split('\t').join(' ');
  const m = /^col(\d+)$/.exec(key);
  return m ? entry.split('\t')[Number(m[1]) - 1] : undefined;
};

function rowItems(ctx: FaceCtx, cells: readonly Cell[], entry: string, rect: Rect): SceneItem[] {
  const min = TEXT_RANGE[ctx.stock].min;
  return cells.flatMap((c) => {
    const text = cellText(c.key, entry)?.trim();
    if (!text) return [];
    const pt = c.size ?? BODY_PT[ctx.stock];
    const set = setText({
      key: c.font ?? 'regular',
      text,
      rect: boxRect(c.box, rect),
      size: [pt, Math.min(pt, min)],
      lines: 1,
      align: c.align ?? 'left',
      valign: 'middle',
      colour: (n) => textColour(ctx.palette, c.colour ?? 'ink', n),
    });
    if (!set) return [];
    ctx.lossy(set.lossy);
    return set.items;
  });
}

export const drawList: Draw = (ctx, p) => {
  const s = p.slot as SlotOf<'list'>;
  const entries = entriesOf(ctx, undefined, s.over).flatMap((e) => {
    const v = guarded(ctx, s.id, e.split('\t').join(' '));
    return v ? [e] : [];
  });
  if (entries.length === 0) return undefined;
  const cap = Math.min(s.max, Math.floor(p.rect.h / s.rowH + 1e-9));
  if (cap < 1) return undefined;
  const cut = s.more && entries.length > cap && cap > 1;
  const shown = entries.slice(0, cut ? cap - 1 : cap);
  const items = shown.flatMap((e, i) =>
    rowItems(ctx, s.row, e, { x: p.rect.x, y: p.rect.y + i * s.rowH, w: p.rect.w, h: s.rowH }),
  );
  if (cut) {
    const rect = { x: p.rect.x, y: p.rect.y + shown.length * s.rowH, w: p.rect.w, h: s.rowH };
    items.push(
      ...rowItems(
        ctx,
        [{ key: 'text', box: { l: 0, t: 0, r: 0, b: 0 } }],
        PAPER_COPY.more(entries.length - shown.length),
        rect,
      ),
    );
  }
  return items.length ? { items, h: (shown.length + (cut ? 1 : 0)) * s.rowH } : undefined;
};
