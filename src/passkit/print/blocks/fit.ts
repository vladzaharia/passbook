/**
 * Region fitting (03 3.6): shrink the sizes up to two steps (never under the floor), then drop
 * blocks from the end. A `keep` block is never dropped: it falls to one line, and a region that
 * still overflows says so. Nothing is clipped; every change is an event.
 */
import type { Rect } from '../box.ts';
import { sceneSafe } from '../guard-scene.ts';
import type { FaceCtx } from '../layout-types.ts';
import type { SceneItem } from '../scene.ts';
import { layoutBlock } from './layout.ts';
import { type Laid, MAX_SHRINK } from './layout-size.ts';
import { type Block, MAX_KEEP } from './schema.ts';
import type { FitEvent } from './types.ts';

export interface Fitted {
  items: SceneItem[];
  h: number;
  events: FitEvent[];
  lossy: boolean;
}

interface Flow extends Fitted {
  fits: boolean;
}

const eventOf = (
  ctx: FaceCtx,
  slot: string,
  block: string,
  event: FitEvent['event'],
  pt?: number,
): FitEvent => ({
  slot,
  block,
  event,
  face: ctx.face,
  size: ctx.input.size,
  ...(pt === undefined ? {} : { pt }),
});

/** One event per block and kind: a block that cannot be placed is reported once, however often it is tried. */
const once = (events: FitEvent[]): FitEvent[] => {
  const seen = new Set<string>();
  return events.filter((e) => {
    const k = `${e.block}:${e.event}`;
    return !seen.has(k) && seen.add(k);
  });
};

function flow(
  ctx: FaceCtx,
  slot: string,
  list: readonly Block[],
  rect: Rect,
  level: number,
  oneLine: boolean,
): Flow {
  const gap = ctx.card ? 1.2 : 2.5;
  const parts: { items: SceneItem[]; h: number; divider: boolean }[] = [];
  const events: FitEvent[] = [];
  let y = rect.y;
  let lossy = false;
  for (const b of list) {
    const l: Laid | undefined = layoutBlock(ctx, b, rect.x, y, rect.w, level, oneLine);
    if (!l) continue;
    if (l.dropped) {
      events.push(eventOf(ctx, slot, b.id, 'dropped'));
      continue;
    }
    if (!sceneSafe({ items: l.items, h: l.h }, 'text', ctx.input.credentials)) {
      ctx.blank(slot);
      continue;
    }
    if (l.pt < l.base) events.push(eventOf(ctx, slot, b.id, 'shrunk', l.pt));
    if (l.ellipsized) events.push(eventOf(ctx, slot, b.id, 'ellipsized'));
    parts.push({ items: l.items, h: l.h, divider: b.kind === 'divider' || l.quiet === true });
    lossy ||= l.lossy;
    y += l.h + gap;
  }
  // A rule or space with nothing under it draws nothing.
  while (parts.at(-1)?.divider) {
    const last = parts.pop();
    y -= (last?.h ?? 0) + gap;
  }
  const h = Math.max(0, y - gap - rect.y);
  return { items: parts.flatMap((p) => p.items), h, events, lossy, fits: h <= rect.h + 1e-6 };
}

export function fitRegion(
  ctx: FaceCtx,
  slot: string,
  blocks: readonly Block[],
  rect: Rect,
): Fitted {
  for (let level = 0; level <= MAX_SHRINK; level++) {
    const r = flow(ctx, slot, blocks, rect, level, false);
    if (r.fits) return r;
  }
  // A block that binds nothing draws nothing, so dropping it frees no room and raises no event.
  const list = blocks.filter((b) => layoutBlock(ctx, b, rect.x, rect.y, rect.w, MAX_SHRINK, false));
  // Only the first MAX_KEEP kept blocks are protected, so kept blocks alone stay inside a region's room.
  const kept = new Set(list.filter((b) => b.keep).slice(0, MAX_KEEP));
  const dropped: FitEvent[] = [];
  for (;;) {
    const r = flow(ctx, slot, list, rect, MAX_SHRINK, false);
    if (r.fits) return { ...r, events: once([...r.events, ...dropped]) };
    // Terms go first (03 3.5 step 6), then the rest from the end.
    const free = list.flatMap((b, i) => (kept.has(b) ? [] : [i]));
    const last = free.findLast((i) => list[i]?.kind === 'terms') ?? free.at(-1) ?? -1;
    if (last < 0) break;
    const [gone] = list.splice(last, 1);
    if (gone) dropped.push(eventOf(ctx, slot, gone.id, 'dropped'));
  }
  const r = flow(ctx, slot, list, rect, MAX_SHRINK, true);
  const events = once([...r.events, ...dropped]);
  if (!r.fits) for (const b of list) events.push(eventOf(ctx, slot, b.id, 'overflow'));
  return { ...r, events };
}
