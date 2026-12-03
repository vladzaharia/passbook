/** `region`: the org's blocks in a design's `details` or `info` area (03 3.3); a saved list replaces the design's own. */
import { admit } from './blocks/admit.ts';
import { baselineForTemplate, contentScope } from './blocks/bind.ts';
import { fitRegion } from './blocks/fit.ts';
import type { Draw } from './layout-types.ts';
import type { SlotOf } from './schema-slots.ts';

export const drawRegion: Draw = (ctx, p) => {
  const s = p.slot as SlotOf<'region'>;
  // An untouched region draws the design's baseline, less the blocks this template cannot bind.
  const saved = ctx.input.blocks?.[s.region];
  const base = saved ? undefined : ctx.baseline?.[s.region];
  const scope = ctx.input.bind ?? contentScope(ctx.input.content);
  const list = admit(ctx, s, saved ?? (base ? baselineForTemplate(base, scope) : []));
  if (list.length === 0) return undefined;
  const r = fitRegion(ctx, s.id, list, p.rect);
  for (const e of r.events) ctx.fit(e);
  ctx.lossy(r.lossy);
  return r.items.length > 0 ? { items: r.items, h: r.h } : undefined;
};
