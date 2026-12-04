/**
 * Block layouts, remembered for one region's fit (03 3.5). The ladder places the same blocks again
 * and again: each shrink level, each cut count it tries, each restart after an eviction. A block
 * laid at the same spot, width and effort comes out the same, so it is laid once. The key holds
 * the exact spot, so nothing is translated and no float changes.
 */
import type { FaceCtx } from '../layout-types.ts';
import type { Cell } from './compile.ts';
import { layoutBlock } from './layout.ts';
import type { Laid } from './layout-size.ts';
import type { Block } from './schema.ts';

export interface Effort {
  level: number;
  oneLine: boolean;
  /** Entries or lines shown, by block id, for blocks fitting has cut. */
  show: ReadonlyMap<string, number>;
}

export type Lay = (b: Block, at: Cell, y: number, e: Effort) => Laid | undefined;

export function memoLay(ctx: FaceCtx): Lay {
  const seen = new Map<Block, Map<string, Laid | undefined>>();
  return (b, at, y, e) => {
    const show = e.show.get(b.id);
    const key = `${at.rect.x}|${y}|${at.rect.w}|${at.align ?? ''}|${e.level}|${e.oneLine ? 1 : 0}|${show ?? ''}`;
    const by = seen.get(b) ?? new Map<string, Laid | undefined>();
    seen.set(b, by);
    if (by.has(key)) return by.get(key);
    const bb: Block =
      b.kind === 'heading' || b.kind === 'note' ? { ...b, align: b.align ?? at.align } : b;
    const l = layoutBlock(ctx, bb, at.rect.x, y, at.rect.w, e.level, e.oneLine, show);
    by.set(key, l);
    return l;
  };
}
