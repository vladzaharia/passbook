/**
 * Fitting a face (03 3.5): each region in `FIT_ORDER` is fitted, and the non-`keep` blocks it cannot
 * hold go to the next region of its chain on the same face, or are dropped when the target does not
 * allow their kind or nothing follows. Computed once per face and read by every region slot. Events
 * come out in one stable order: per region, shrunk, cut, moved or dropped, ellipsized, overflow.
 */
import type { FaceCtx } from '../layout-types.ts';
import type { SceneItem } from '../scene.ts';
import { compileFace } from './compile.ts';
import { fitRegion, type Put } from './fit.ts';
import type { Block, BlockRegion } from './schema.ts';
import type { FitEvent } from './types.ts';

export interface FaceFit {
  /** What each region slot draws, by slot id. */
  slots: Map<string, { items: SceneItem[]; h: number }>;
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
  const fit: FaceFit = { slots: new Map(), puts: [], events: [] };
  let lossy = false;
  for (const plan of plans) {
    const scaled: FaceCtx = { ...ctx, scale: { base: plan.slot.base, max: plan.slot.max } };
    const list = [...plan.blocks, ...(incoming.get(plan.region) ?? [])];
    const r = fitRegion(scaled, plan, list, plan.next === 'drop');
    fit.events.push(...r.events);
    const target = plan.next === 'drop' ? undefined : byRegion.get(plan.next);
    const goes = (b: Block) => target?.allow.has(b.kind) === true;
    if (target)
      incoming.set(target.region, [...(incoming.get(target.region) ?? []), ...r.out.filter(goes)]);
    for (const b of r.evicted) {
      const base = { slot: plan.slot.id, block: b.id, face: ctx.face, size: ctx.input.size };
      fit.events.push(
        target && goes(b)
          ? { ...base, event: 'moved', to: target.slot.id }
          : { ...base, event: 'dropped' },
      );
    }
    fit.events.push(...r.late);
    lossy ||= r.lossy;
    const bottom = Math.max(0, ...r.puts.map((q) => q.rect.y + q.rect.h));
    const top = plan.cells[0]?.rect.y ?? 0;
    fit.slots.set(plan.slot.id, {
      items: r.puts.flatMap((q) => q.items),
      h: Math.max(0, bottom - top),
    });
    for (const put of r.puts) fit.puts.push({ slot: plan.slot.id, put });
  }
  for (const e of fit.events) ctx.fit(e);
  ctx.lossy(lossy);
  faces.set(ctx, fit);
  return fit;
}
