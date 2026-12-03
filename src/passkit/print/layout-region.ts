/** `region`: the org's blocks in a region of a design (03 3.2, 3.5); a saved list replaces the design's own. Fitted once per face. */
import { fitFace } from './blocks/fit-face.ts';
import type { Draw } from './layout-types.ts';
import type { SlotOf } from './schema-slots.ts';

export const drawRegion: Draw = (ctx, p) => {
  const r = fitFace(ctx).slots.get((p.slot as SlotOf<'region'>).id);
  return r && r.items.length > 0 ? r : undefined;
};
