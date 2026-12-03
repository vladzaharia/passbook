/** `region`: the org's blocks in a design's `details` or `info` area (03 3.3); a saved list replaces the design's own. */
import { admit } from './blocks/admit.ts';
import { fitRegion } from './blocks/fit.ts';
import type { Draw } from './layout-types.ts';
import type { SlotOf } from './schema-slots.ts';

export const drawRegion: Draw = (ctx, p) => {
  const s = p.slot as SlotOf<'region'>;
  const list = admit(ctx, s, ctx.input.blocks?.[s.region] ?? ctx.baseline?.[s.region] ?? []);
  if (list.length === 0) return undefined;
  const r = fitRegion(ctx, s.id, list, p.rect);
  for (const e of r.events) ctx.fit(e);
  ctx.lossy(r.lossy);
  return r.items.length > 0 ? { items: r.items, h: r.h } : undefined;
};
