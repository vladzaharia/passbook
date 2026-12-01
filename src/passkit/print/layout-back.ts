/** `back`: the org's blocks on a card back (02 1.6), flowing from the top; a block that does not fit goes, last first. */
import { guarded, setText } from './layout-text.ts';
import { type Draw, LEADING, PT } from './layout-types.ts';
import { ellipsize, wrapText } from './measure.ts';
import type { SceneItem } from './scene.ts';
import type { SlotOf } from './schema-slots.ts';

const MAX_BLOCKS = 6;
const MAX_ROWS = 4;
const SIZE = { card: 6, other: 8 };

export const drawBack: Draw = (ctx, p) => {
  const s = p.slot as SlotOf<'back'>;
  const raw = Object.hasOwn(ctx.input.content.roles, 'back')
    ? ctx.input.content.roles.back
    : undefined;
  const blocks = (typeof raw === 'string' ? raw.split('\n\n') : (raw ?? []))
    .map((b) => guarded(ctx, s.id, b.trim()))
    .filter((b): b is string => Boolean(b))
    .slice(0, Math.min(s.max ?? MAX_BLOCKS, MAX_BLOCKS));
  // Blocks that each pass can still spell a credential between them: the whole flow goes.
  if (blocks.length > 1 && !guarded(ctx, s.id, blocks.join(' '))) return undefined;
  const pt = s.size ?? (ctx.card ? SIZE.card : SIZE.other);
  const mm = pt * PT;
  const gap = ctx.card ? 1.5 : 3;
  const bottom = p.rect.y + p.rect.h;
  const items: SceneItem[] = [];
  let y = p.rect.y;
  for (const block of blocks) {
    let rows = wrapText('regular', block, mm, p.rect.w);
    if (rows.length > MAX_ROWS)
      rows = [
        ...rows.slice(0, MAX_ROWS - 1),
        ellipsize('regular', rows.slice(MAX_ROWS - 1).join(' '), mm, p.rect.w),
      ];
    const h = (rows.length - 1) * mm * LEADING + mm;
    if (y + h > bottom + 1e-6) break;
    const set = setText({
      key: 'regular',
      text: rows.join(' '),
      rect: { ...p.rect, y, h },
      size: [pt, pt],
      lines: rows.length,
      colour: () => ctx.palette.ink,
    });
    if (!set) continue;
    ctx.lossy(set.lossy);
    items.push(...set.items);
    y += set.h + gap;
  }
  if (items.length === 0) return undefined;
  return { items, h: y - gap - p.rect.y };
};
