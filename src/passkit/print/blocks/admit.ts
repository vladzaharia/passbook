/**
 * What a face admits (03 3.9): one code, two images and three kept blocks across all its regions,
 * and no code on a solo or strip face or in a region whose `allow` leaves it out. The first block
 * in drawing order wins; a refused block is reported as dropped and draws nothing.
 */
import type { FaceCtx } from '../layout-types.ts';
import type { SlotOf } from '../schema-slots.ts';
import { MAX_CODES_PER_FACE, MAX_IMAGES_PER_FACE, MAX_KEEP } from './limits.ts';
import type { Block } from './schema.ts';

interface Tally {
  codes: number;
  images: number;
  keeps: number;
  verdict: Map<string, Block | null>;
}
const faces = new WeakMap<FaceCtx, Tally>();

export function admit(ctx: FaceCtx, s: SlotOf<'region'>, list: readonly Block[]): Block[] {
  const t = faces.get(ctx) ?? { codes: 0, images: 0, keeps: 0, verdict: new Map() };
  faces.set(ctx, t);
  const out: Block[] = [];
  for (const b of list) {
    const key = `${s.id}:${b.id}`;
    let v = t.verdict.get(key);
    if (v === undefined) {
      v = decide(ctx, s, b, t);
      t.verdict.set(key, v);
      if (v === null)
        ctx.fit({
          slot: s.id,
          block: b.id,
          event: 'dropped',
          face: ctx.face,
          size: ctx.input.size,
        });
    }
    if (v) out.push(v);
  }
  return out;
}

function decide(ctx: FaceCtx, s: SlotOf<'region'>, b: Block, t: Tally): Block | null {
  if (b.kind === 'code') {
    const barred =
      ctx.face === 'solo' || ctx.stock === 'strip' || s.allow?.includes('code') === false;
    if (barred || t.codes >= MAX_CODES_PER_FACE) return null;
    t.codes++;
  } else if (b.kind === 'image') {
    if (t.images >= MAX_IMAGES_PER_FACE) return null;
    t.images++;
  }
  if (!b.keep) return b;
  if (++t.keeps <= MAX_KEEP) return b;
  // Past the limit the block stays, but as an ordinary one: the org is told (03 3.9).
  ctx.fit({ slot: s.id, block: b.id, event: 'demoted', face: ctx.face, size: ctx.input.size });
  return { ...b, keep: undefined };
}
