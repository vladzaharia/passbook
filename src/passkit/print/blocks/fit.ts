/**
 * Region fitting (03 3.6): shrink the sizes up to two steps (never under the floor), then drop
 * blocks from the end. A `keep` block is never dropped: it falls to one line, and a region that
 * still overflows says so. Nothing is clipped; every change is an event.
 */
import type { Rect } from '../box.ts';
import { sceneSafe } from '../guard-scene.ts';
import type { FaceCtx } from '../layout-types.ts';
import type { SceneItem } from '../scene.ts';
import { type Laid, layoutBlock, MAX_SHRINK } from './layout.ts';
import { type Block, MAX_KEEP } from './schema.ts';

export const FIT_EVENTS = ['shrunk', 'dropped', 'ellipsized', 'overflow'] as const;
export interface FitEvent {
  /** The region slot. */
  slot: string;
  block: string;
  event: (typeof FIT_EVENTS)[number];
}

export interface Fitted {
  items: SceneItem[];
  h: number;
  events: FitEvent[];
  lossy: boolean;
}

interface Flow extends Fitted {
  fits: boolean;
}

function flow(
  ctx: FaceCtx,
  slot: string,
  list: readonly Block[],
  rect: Rect,
  level: number,
  oneLine: boolean,
): Flow {
  const gap = ctx.card ? 1.2 : 2.5;
  const items: SceneItem[] = [];
  const events: FitEvent[] = [];
  let y = rect.y;
  let lossy = false;
  for (const b of list) {
    const l: Laid | undefined = layoutBlock(ctx, b, rect.x, y, rect.w, level, oneLine);
    if (!l) continue;
    if (!sceneSafe({ items: l.items, h: l.h }, 'text', ctx.input.credentials)) {
      ctx.blank(b.id);
      continue;
    }
    if (l.pt < l.base) events.push({ slot, block: b.id, event: 'shrunk' });
    if (l.ellipsized) events.push({ slot, block: b.id, event: 'ellipsized' });
    items.push(...l.items);
    lossy ||= l.lossy;
    y += l.h + gap;
  }
  const h = Math.max(0, y - gap - rect.y);
  return { items, h, events, lossy, fits: h <= rect.h + 1e-6 };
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
  const list = [...blocks];
  // Only the first MAX_KEEP kept blocks are protected, so kept blocks alone stay inside a region's room.
  const kept = new Set(list.filter((b) => b.keep).slice(0, MAX_KEEP));
  const dropped: FitEvent[] = [];
  for (;;) {
    const r = flow(ctx, slot, list, rect, MAX_SHRINK, false);
    if (r.fits) return { ...r, events: [...r.events, ...dropped] };
    let last = -1;
    list.forEach((b, i) => {
      if (!kept.has(b)) last = i;
    });
    if (last < 0) break;
    const [gone] = list.splice(last, 1);
    if (gone) dropped.push({ slot, block: gone.id, event: 'dropped' });
  }
  const r = flow(ctx, slot, list, rect, MAX_SHRINK, true);
  const events = [...r.events, ...dropped];
  if (!r.fits) for (const b of list) events.push({ slot, block: b.id, event: 'overflow' });
  return { ...r, events };
}
