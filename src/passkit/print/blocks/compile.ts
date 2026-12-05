/**
 * Compiles a face's regions into a fit plan (03 3.2, 3.5): the boxes of each region split into
 * cells (a box, or a column of a box), the blocks each region holds (its own, then those of regions
 * that alias it), and where overflow goes. Fixed order everywhere; no clock, no key-order reads.
 */
import type { Rect } from '../box.ts';
import type { FaceCtx } from '../layout-types.ts';
import { declarationsOf, omittedRegions, resolveRegion } from '../region-decl.ts';
import { formatOf } from '../schema-base.ts';
import type { SlotOf } from '../schema-slots.ts';
import { admit } from './admit.ts';
import { baselineForTemplate, contentScope } from './bind.ts';
import {
  allowedKinds,
  blockCap,
  MAX_REGION_GAP_MM,
  MIN_REGION_GAP_MM,
  type OverflowTarget,
  overflowTargets,
  REGION_FLOOR_MM,
  regionStock,
} from './regions.ts';
import type { Block, BlockRegion } from './schema.ts';

/** Regions are fitted in this order, so a block only ever moves to a region fitted after its own. */
export const FIT_ORDER: readonly BlockRegion[] = [
  'lead',
  'stub',
  'details',
  'info',
  'foot',
  'cutout',
];

export interface Cell {
  rect: Rect;
  align: 'left' | 'center' | 'right';
}

export interface RegionPlan {
  region: BlockRegion;
  slot: SlotOf<'region'>;
  /** Boxes in declared order, each split into its columns. */
  cells: Cell[];
  gap: number;
  /** Blocks the region holds before it overflows (`keep` blocks may exceed it). */
  cap: number;
  allow: ReadonlySet<string>;
  /** The region fitted next that takes this region's overflow, or `drop`. */
  next: BlockRegion | 'drop';
  blocks: Block[];
}

const gapOf = (ctx: FaceCtx, s: SlotOf<'region'>): number =>
  Math.min(MAX_REGION_GAP_MM, Math.max(MIN_REGION_GAP_MM, s.gap ?? (ctx.card ? 1.5 : 2.5)));

function cellsOf(ctx: FaceCtx, s: SlotOf<'region'>, boxes: readonly Rect[], gap: number): Cell[] {
  const floorW = REGION_FLOOR_MM[ctx.card ? 'card' : 'paper'].w;
  return boxes.flatMap((box, i) => {
    const align = s.align[Math.min(i, s.align.length - 1)] ?? 'left';
    // `columns` that would leave a column under the stock's smallest box fall back to one.
    const wanted = s.columns ?? 1;
    const cols = wanted > 1 && (box.w - gap * (wanted - 1)) / wanted >= floorW ? wanted : 1;
    const w = (box.w - gap * (cols - 1)) / cols;
    return Array.from({ length: cols }, (_, c) => ({
      rect: { x: box.x + c * (w + gap), y: box.y, w, h: box.h },
      align,
    }));
  });
}

export function compileFace(ctx: FaceCtx): RegionPlan[] {
  const placed = [...ctx.slots.values()];
  const { byRegion } = declarationsOf(placed, { regions: ctx.regions });
  const stock = regionStock(formatOf(ctx.input.size), ctx.face);
  const plans = new Map<BlockRegion, RegionPlan>();
  for (const region of FIT_ORDER) {
    const p = placed.find((q) => q.slot.type === 'region' && q.slot.region === region);
    if (p?.slot.type !== 'region' || !p.boxes) continue;
    const s = p.slot;
    const gap = gapOf(ctx, s);
    const rank = FIT_ORDER.indexOf(region);
    const own = overflowTargets(region);
    // A frame may skip ahead in the chain, never back: an `overflow` outside the chain is ignored.
    const from = s.overflow === undefined ? 0 : Math.max(0, own.indexOf(s.overflow));
    let next: OverflowTarget = 'drop';
    for (const t of own.slice(from)) {
      if (t === 'drop') break;
      const r = resolveRegion(byRegion, t);
      // Skipped: a step that is `none`, or resolves back to this region or one fitted earlier.
      if (r.ok && FIT_ORDER.indexOf(r.region) > rank) {
        next = r.region;
        break;
      }
    }
    plans.set(region, {
      region,
      slot: s,
      cells: cellsOf(ctx, s, p.boxes, gap),
      gap,
      cap: s.blocks ?? blockCap(region, stock),
      allow: new Set<string>(s.allow ?? allowedKinds(region, stock)),
      next,
      blocks: [],
    });
  }
  // A region's blocks flow into its target after the target's own: fixed order, one admission tally.
  for (const aliased of [false, true])
    for (const region of FIT_ORDER) {
      const r = resolveRegion(byRegion, region);
      const plan = r.ok ? plans.get(r.region) : undefined;
      if (!plan || (r.ok && r.region !== region) !== aliased) continue;
      const saved = ctx.input.blocks?.[region];
      const base = saved ? undefined : ctx.baseline?.[region];
      // An untouched region draws the design's baseline, less the blocks this template cannot bind.
      const list =
        saved ??
        (base ? baselineForTemplate(base, ctx.input.bind ?? contentScope(ctx.input.content)) : []);
      plan.blocks.push(...admit(ctx, plan.slot, list));
    }
  // An omitted region with an `omitTo` draws its blocks in that region, after the others.
  for (const region of omittedRegions({ regions: ctx.regions })) {
    const to = ctx.omitTo?.[region];
    const plan = to ? plans.get(to) : undefined;
    if (!plan) continue;
    const saved = ctx.input.blocks?.[region];
    const base = saved ? undefined : ctx.baseline?.[region];
    const list =
      saved ??
      (base ? baselineForTemplate(base, ctx.input.bind ?? contentScope(ctx.input.content)) : []);
    plan.blocks.push(...admit(ctx, plan.slot, list));
  }
  return FIT_ORDER.flatMap((r) => plans.get(r) ?? []);
}
