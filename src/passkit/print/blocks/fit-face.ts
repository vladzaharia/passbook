/**
 * Fitting a face (03 3.5): each region in `FIT_ORDER` is fitted, and the non-`keep` blocks it cannot
 * hold go to the next region of its chain on the same face, or are dropped when the target does not
 * allow their kind or nothing follows. Computed once per face and read by every region slot. Events
 * come out in one stable order: per region, shrunk, cut, moved or dropped, ellipsized, overflow.
 */
import type { Rect } from '../box.ts';
import type { FaceCtx } from '../layout-types.ts';
import { omittedRegions } from '../region-decl.ts';
import type { SceneItem } from '../scene.ts';
import { baselineForTemplate, contentScope } from './bind.ts';
import { compileFace, type RegionPlan } from './compile.ts';
import { fitRegion, type Put } from './fit.ts';
import type { Block, BlockRegion } from './schema.ts';
import type { FitEvent } from './types.ts';

export interface FaceFit {
  /** What each region slot draws, by slot id. */
  slots: Map<string, { items: SceneItem[]; h: number; blocks: { id: string; rect: Rect }[] }>;
  /** Where every drawn block sits, in region and flow order. */
  puts: { slot: string; put: Put }[];
  events: FitEvent[];
}

const faces = new WeakMap<FaceCtx, FaceFit>();

export function fitFace(ctx: FaceCtx): FaceFit {
  const cached = faces.get(ctx);
  if (cached) return cached;
  const plans = compileFace(ctx);
  const byRegion = new Map(plans.map((p) => [p.region, p]));
  const incoming = new Map<BlockRegion, Block[]>();
  // Blocks that reach a region from several sources and several rounds stay in source order.
  const seq = new Map<Block, number>();
  for (const p of plans) for (const b of p.blocks) seq.set(b, seq.size);
  const give = (to: RegionPlan, bs: readonly Block[]) =>
    incoming.set(
      to.region,
      [...(incoming.get(to.region) ?? []), ...bs].sort(
        (a, b) => (seq.get(a) ?? 0) - (seq.get(b) ?? 0),
      ),
    );
  const nextOf = (p: RegionPlan) => (p.next === 'drop' ? undefined : byRegion.get(p.next));
  const scaledOf = (p: RegionPlan): FaceCtx => ({
    ...ctx,
    scale: { base: p.slot.base, max: p.slot.max },
  });
  /** A kept block with nowhere in the chain to go stays where it is. */
  const room = (t: RegionPlan, b: Block): boolean =>
    fitRegion(
      scaledOf(t),
      t,
      [...t.blocks, ...(incoming.get(t.region) ?? []), b],
      t.next === 'drop',
    ).puts.some((q) => q.block === b);
  /** The first later region of the chain that allows the kind; a kept block also needs room there. */
  const home = (from: RegionPlan, b: Block): RegionPlan | undefined => {
    for (let t = nextOf(from); t; t = nextOf(t))
      if (t.allow.has(b.kind) && (!b.keep || room(t, b))) return t;
    return undefined;
  };
  const fit: FaceFit = { slots: new Map(), puts: [], events: [] };
  let lossy = false;
  for (const plan of plans) {
    const base = (b: Block) => ({
      slot: plan.slot.id,
      block: b.id,
      face: ctx.face,
      size: ctx.input.size,
    });
    const arrived = [...plan.blocks, ...(incoming.get(plan.region) ?? [])];
    // A kind the region does not allow is kept, not drawn: it goes to a region that does, or is dropped.
    const moves: FitEvent[] = [];
    const send = (b: Block, to: RegionPlan | undefined) => {
      if (to) give(to, [b]);
      moves.push(
        to ? { ...base(b), event: 'moved', to: to.slot.id } : { ...base(b), event: 'dropped' },
      );
    };
    for (const b of arrived) if (!plan.allow.has(b.kind)) send(b, home(plan, b));
    let list = arrived.filter((b) => plan.allow.has(b.kind));
    const clamp = new Set<string>();
    let r = fitRegion(scaledOf(plan), plan, list, plan.next === 'drop', clamp);
    // A kept block the region cannot hold moves to a later region with room, else is clamped to its box.
    while (r.stuck[0]) {
      const b = r.stuck[0];
      const to = home(plan, b);
      if (to) {
        send(b, to);
        list = list.filter((q) => q !== b);
      } else clamp.add(b.id);
      r = fitRegion(scaledOf(plan), plan, list, plan.next === 'drop', clamp);
    }
    fit.events.push(...r.events);
    const target = nextOf(plan);
    const goes = (b: Block) => target?.allow.has(b.kind) === true;
    if (target) give(target, r.out.filter(goes));
    fit.events.push(...moves);
    for (const b of r.evicted)
      fit.events.push(
        target && goes(b)
          ? { ...base(b), event: 'moved', to: target.slot.id }
          : { ...base(b), event: 'dropped' },
      );
    fit.events.push(...r.late);
    lossy ||= r.lossy;
    const bottom = Math.max(0, ...r.puts.map((q) => q.rect.y + q.rect.h));
    const top = plan.cells[0]?.rect.y ?? 0;
    fit.slots.set(plan.slot.id, {
      items: r.puts.flatMap((q) => q.items),
      h: Math.max(0, bottom - top),
      blocks: r.puts.map((q) => ({ id: q.block.id, rect: q.rect })),
    });
    for (const put of r.puts) fit.puts.push({ slot: plan.slot.id, put });
  }
  // A region the frame omits at this size draws nothing; each of its blocks is reported once, apart from a drop, unless `omitTo` moved it to a drawn region.
  for (const region of omittedRegions({ regions: ctx.regions })) {
    const to = ctx.omitTo?.[region];
    if (to && byRegion.has(to)) continue;
    const saved = ctx.input.blocks?.[region];
    const base = saved ? undefined : ctx.baseline?.[region];
    const list =
      saved ??
      (base ? baselineForTemplate(base, ctx.input.bind ?? contentScope(ctx.input.content)) : []);
    for (const b of list)
      fit.events.push({
        slot: '',
        block: b.id,
        event: 'omitted',
        face: ctx.face,
        size: ctx.input.size,
        region,
      });
  }
  for (const e of fit.events) ctx.fit(e);
  ctx.lossy(lossy);
  faces.set(ctx, fit);
  return fit;
}
