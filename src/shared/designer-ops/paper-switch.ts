import {
  isUntouched,
  type Baselines as StoredBaselines,
  type StoredRegions,
} from '@/passkit/print/blocks/baseline.ts';
import { switchDesign } from '@/passkit/print/blocks/baseline-switch.ts';
import { BLOCK_REGIONS, type BlockRegion } from '@/passkit/print/blocks/schema.ts';
import type { DesignDoc } from '@/shared/designer-ops/doc.ts';
import type { Baselines } from '@/shared/designer-ops/paper-block-lists.ts';

type Dict = Record<string, unknown>;

const dictOf = (v: unknown): Dict =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Dict) : {};

/** The design a `paper` block names. */
export const paperDesignOf = (paper: unknown): unknown => dictOf(paper).design;

const storedOf = (paper: unknown): StoredRegions | undefined => {
  const regions = dictOf(dictOf(paper).blocks).regions as StoredRegions | undefined;
  return regions && Object.keys(regions).length > 0 ? regions : undefined;
};

const asStored = (b: Baselines): StoredBaselines => b as unknown as StoredBaselines;
const drawnBy = (to: Baselines) => new Set(Object.keys(to) as BlockRegion[]);

/**
 * A `paper` op that changes the design re-seats stored blocks (03 3.7): untouched baseline copies
 * follow the new baseline, edits stay, regions the new design does not draw are kept, not drawn.
 * One rule for the designer's reducer and the ops endpoint, which pass the same baselines; `after`
 * is the document with the patch applied. `from` is absent when the old design is unknown.
 */
export function switchPaperBlocks(
  after: DesignDoc,
  from: Baselines | undefined,
  to: Baselines | undefined,
): DesignDoc {
  const paper = dictOf(after.manifest.paper);
  const stored = storedOf(paper);
  if (!stored || !to) return after;
  const { regions } = switchDesign({
    stored,
    ...(from ? { from: asStored(from) } : {}),
    to: asStored(to),
    drawn: drawnBy(to),
  });
  return {
    ...after,
    manifest: {
      ...after.manifest,
      paper: { ...paper, blocks: { ...dictOf(paper.blocks), regions } },
    },
  };
}

export interface SwitchSummary {
  /** Blocks the org added or edited: they stay. */
  kept: number;
  /** Blocks that come from the new design's baseline, unedited. */
  rebuilt: number;
  /** Baseline blocks the org removed: they stay removed. */
  removed: number;
  /** Kept blocks in a region the new design does not draw: kept, not printed. */
  noPlace: number;
}

/** What `switchPaperBlocks` does to a `paper` block, counted from the same rule. */
export function switchSummary(
  paper: unknown,
  from: Baselines | undefined,
  to: Baselines | undefined,
): SwitchSummary {
  const out: SwitchSummary = { kept: 0, rebuilt: 0, removed: 0, noPlace: 0 };
  const stored = storedOf(paper);
  if (!stored) return out;
  for (const list of Object.values(stored)) out.removed += list?.removed?.length ?? 0;
  if (!to) {
    for (const list of Object.values(stored)) out.kept += list?.blocks.length ?? 0;
    return out;
  }
  const next = asStored(to);
  const { regions } = switchDesign({
    stored,
    ...(from ? { from: asStored(from) } : {}),
    to: next,
    drawn: drawnBy(to),
  });
  for (const region of BLOCK_REGIONS) {
    const blocks = regions[region]?.blocks ?? [];
    if (!(region in to)) out.noPlace += blocks.length;
    else
      for (const b of blocks) {
        const base = b.from ? next[region]?.find((x) => x.id === b.from) : undefined;
        if (b.from && base && isUntouched(b, base)) out.rebuilt += 1;
        else out.kept += 1;
      }
  }
  return out;
}
