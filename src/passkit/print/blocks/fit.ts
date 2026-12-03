/**
 * Fitting one region (03 3.5): blocks flow through the region's cells in order, a block whole in
 * one cell or not at all. The ladder, in the spec's order: shrink up to two steps (3), cut lists,
 * columns and terms (4), then move non-`keep` blocks off the end (5, 6; the caller sends them on),
 * and last, `keep` blocks alone ellipsize to one line (7). Nothing is clipped; no clock, no float
 * compare without `REGION_TOL_MM`.
 */

import type { Rect } from '../box.ts';
import { sceneSafe } from '../guard-scene.ts';
import type { FaceCtx } from '../layout-types.ts';
import type { SceneItem } from '../scene.ts';
import type { Cell, RegionPlan } from './compile.ts';
import { type Effort, type Lay, memoLay } from './fit-cache.ts';
import { squeeze } from './fit-clamp.ts';
import { layoutBlock } from './layout.ts';
import { type Laid, MAX_SHRINK } from './layout-size.ts';
import { REGION_TOL_MM } from './regions.ts';
import type { Block } from './schema.ts';
import type { FitEvent } from './types.ts';

/** One block laid out: where it sits and what it drew. */
export interface Put {
  block: Block;
  cell: number;
  /** The block's box in page mm. */
  rect: Rect;
  items: SceneItem[];
  laid: Laid;
}

interface Placement {
  puts: Put[];
  unplaced: Block[];
  /** Kept blocks drawn cut under their fewest: each raises `overflow`. */
  clamped: Block[];
  cuts: Map<string, NonNullable<Laid['cuts']>>;
  lossy: boolean;
  /** Kept dividers and spacers left out because they separate nothing. */
  silent: Block[];
}

export interface RegionFit {
  puts: Put[];
  /** Blocks taken out, in their original order. */
  out: Block[];
  /** The same blocks in the order they left: `terms` first in the last region, then from the end. */
  evicted: Block[];
  /** Shrunk and cut, before the caller's moved and dropped. */
  events: FitEvent[];
  /** Ellipsized and overflow, after them. */
  late: FitEvent[];
  lossy: boolean;
  /** The ladder gave up on these kept blocks: cut under their fewest or not drawn (a hard issue). */
  overflow: Block[];
  /** Kept blocks no cell holds and the caller has not cleared to be clamped: it moves them or clamps them. */
  stuck: Block[];
}

const NO_CLAMP: ReadonlySet<string> = new Set();
const quiet = (l: Laid, b: Block) => b.kind === 'divider' || l.quiet === true;

function place(
  lay: Lay,
  ctx: FaceCtx,
  plan: RegionPlan,
  list: readonly Block[],
  e: Effort,
  clamp: ReadonlySet<string> = NO_CLAMP,
): Placement {
  const { cells, gap } = plan;
  const puts: Put[] = [];
  const unplaced: Block[] = [];
  const clamped: Block[] = [];
  const silent: Block[] = [];
  const cuts = new Map<string, NonNullable<Laid['cuts']>>();
  let lossy = false;
  let ci = 0;
  let y = cells[0]?.rect.y ?? 0;
  for (const b of list) {
    const startCell = ci;
    const startY = y;
    for (;;) {
      const cell = cells[ci];
      const at = cell ?? cells[cells.length - 1];
      if (!at) break;
      const start = cell ? y : at.rect.y;
      const l = lay(b, at, start, e);
      if (!l) break;
      if (l.cuts) cuts.set(b.id, l.cuts);
      if (!cell) {
        const sq = clamp.has(b.id) ? squeeze(lay, plan, b, l, e, startCell, startY) : undefined;
        if (!sq) unplaced.push(b);
        else {
          const at = plan.cells[sq.cell] as Cell;
          puts.push({
            block: b,
            cell: sq.cell,
            rect: { x: at.rect.x, y: sq.y, w: at.rect.w, h: sq.laid.h },
            items: sq.laid.items,
            laid: sq.laid,
          });
          clamped.push(b);
          lossy ||= sq.laid.lossy;
          ci = sq.cell;
          y = sq.y + sq.laid.h + gap;
        }
        break;
      }
      if (!sceneSafe({ items: l.items, h: l.h }, 'text', ctx.input.credentials)) {
        ctx.blank(plan.slot.id);
        break;
      }
      if (!l.dropped && y + l.h <= cell.rect.y + cell.rect.h + REGION_TOL_MM) {
        // Spacing at the top of a later cell separates nothing.
        if (ci > 0 && y === cell.rect.y && quiet(l, b)) {
          if (b.keep) silent.push(b);
        } else {
          puts.push({
            block: b,
            cell: ci,
            rect: { x: cell.rect.x, y, w: cell.rect.w, h: l.h },
            items: l.items,
            laid: l,
          });
          lossy ||= l.lossy;
          y += l.h + gap;
        }
        break;
      }
      // Spacing that does not fit separates nothing: it goes, and no block moves for it.
      if (!l.dropped && !b.keep && quiet(l, b)) break;
      ci++;
      y = cells[ci]?.rect.y ?? y;
    }
  }
  // A rule or space with nothing under it in its cell draws nothing.
  for (let i = puts.length - 1; i >= 0; i--) {
    const p = puts[i];
    if (p && quiet(p.laid, p.block) && puts[i + 1]?.cell !== p.cell) {
      puts.splice(i, 1);
      if (p.block.keep) silent.push(p.block);
    }
  }
  return { puts, unplaced, clamped, cuts, lossy, silent };
}

const NONE: ReadonlyMap<string, number> = new Map();

/** All the way down: smallest type, every cuttable block cut to its fewest. Nothing the ladder does fits less. */
function floorFits(lay: Lay, ctx: FaceCtx, plan: RegionPlan, list: readonly Block[]): boolean {
  const a = place(lay, ctx, plan, list, { level: MAX_SHRINK, oneLine: false, show: NONE });
  if (a.unplaced.length === 0) return true;
  const show = new Map<string, number>();
  for (const [id, c] of a.cuts) show.set(id, c.min);
  return (
    place(lay, ctx, plan, list, { level: MAX_SHRINK, oneLine: false, show }).unplaced.length === 0
  );
}

/** Rungs 3 and 4: shrink, then cut the last cuttable block (kept ones last) to the most entries that fit. */
function ladder(
  lay: Lay,
  ctx: FaceCtx,
  plan: RegionPlan,
  list: readonly Block[],
): Placement | undefined {
  let p: Placement | undefined;
  for (let level = 0; level <= MAX_SHRINK; level++) {
    p = place(lay, ctx, plan, list, { level, oneLine: false, show: NONE });
    if (p.unplaced.length === 0) return p;
  }
  const cuts = p?.cuts ?? new Map();
  const order = [...list].reverse().sort((a, b) => Number(!!a.keep) - Number(!!b.keep));
  const show = new Map<string, number>();
  for (const b of order) {
    const c = cuts.get(b.id);
    if (!c || c.shown - 1 < c.min) continue;
    const tryAt = (n: number) => {
      show.set(b.id, n);
      const q = place(lay, ctx, plan, list, { level: MAX_SHRINK, oneLine: false, show });
      return q.unplaced.length === 0 ? q : undefined;
    };
    // Fewer entries never take more room, so the most that fit is found by halving.
    let best = tryAt(c.min);
    if (!best) continue;
    let lo = c.min;
    let hi = c.shown - 1;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      const q = tryAt(mid);
      if (q) {
        best = q;
        lo = mid;
      } else hi = mid - 1;
    }
    return best;
  }
  return undefined;
}

const ev = (
  ctx: FaceCtx,
  plan: RegionPlan,
  block: Block,
  event: FitEvent['event'],
  extra: Partial<FitEvent> = {},
): FitEvent => ({
  slot: plan.slot.id,
  block: block.id,
  event,
  face: ctx.face,
  size: ctx.input.size,
  ...extra,
});

/** `last`: nothing follows this region, so `terms` leave first (03 3.5 step 6). */
export function fitRegion(
  ctx: FaceCtx,
  plan: RegionPlan,
  input: readonly Block[],
  last: boolean,
  clamp: ReadonlySet<string> = NO_CLAMP,
): RegionFit {
  // A block that binds nothing draws nothing: it frees no room and raises no event.
  const list = input.filter((b) => layoutBlock(ctx, b, 0, 0, 100, MAX_SHRINK, false) !== undefined);
  const lay = memoLay(ctx);
  const out: Block[] = [];
  let p: Placement | undefined;
  for (;;) {
    const kept = list.filter((b) => b.keep).length;
    // Blocks past the region's capacity overflow like content that does not fit.
    // The floor decides what leaves, so the ladder runs once, not once per eviction.
    if (list.length <= Math.max(plan.cap, kept) && floorFits(lay, ctx, plan, list)) {
      p = ladder(lay, ctx, plan, list);
      if (p) break;
    }
    const free = list.flatMap((b, i) => (b.keep ? [] : [i]));
    const at = (last ? free.findLast((i) => list[i]?.kind === 'terms') : undefined) ?? free.at(-1);
    if (at === undefined) break;
    out.push(...list.splice(at, 1));
  }
  const events: FitEvent[] = [];
  const late: FitEvent[] = [];
  let overflow: Block[] = [];
  if (!p) {
    // Step 7: only `keep` blocks are left. One line each, at the floor size, cut to their fewest.
    const show = new Map<string, number>();
    const first = place(lay, ctx, plan, list, { level: MAX_SHRINK, oneLine: false, show });
    for (const [id, c] of first.cuts) show.set(id, c.min);
    p = place(lay, ctx, plan, list, { level: MAX_SHRINK, oneLine: true, show }, clamp);
    overflow = [...p.unplaced, ...p.clamped];
  }
  // A kept block no cell holds is not drawn here: the caller moves it or sends it back clamped.
  const stuck = p.unplaced.filter((b) => !clamp.has(b.id));
  const puts = [...p.puts];
  const index = (b: Block) => input.indexOf(b);
  for (const q of puts)
    if (q.laid.pt < q.laid.base) events.push(ev(ctx, plan, q.block, 'shrunk', { pt: q.laid.pt }));
  for (const q of puts) {
    const c = q.laid.cuts;
    if (c && c.shown < c.total) events.push(ev(ctx, plan, q.block, 'cut', { rows: c.shown }));
  }
  for (const b of p.silent) events.push(ev(ctx, plan, b, 'dropped'));
  // Moved or dropped: the caller knows which; it reads `out` in original order.
  const evicted = [...out];
  out.sort((a, b) => index(a) - index(b));
  for (const q of puts) if (q.laid.ellipsized) late.push(ev(ctx, plan, q.block, 'ellipsized'));
  for (const b of overflow) late.push(ev(ctx, plan, b, 'overflow'));
  return { puts, out, evicted, events, late, lossy: p.lossy, overflow, stuck };
}
