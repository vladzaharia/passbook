import {
  isUntouched,
  type Baselines as StoredBaselines,
  type StoredRegions,
} from '@/passkit/print/blocks/baseline.ts';
import { switchDesign } from '@/passkit/print/blocks/baseline-switch.ts';
import { BLOCK_REGIONS, type BlockRegion } from '@/passkit/print/blocks/schema.ts';
import { slotEditRefusal } from '@/passkit/print/slot-rules.ts';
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

/** What a design offers the org's content edits: the slots it draws, and the options it has (absent: unknown, none dropped). */
export interface DesignOffer {
  /** The slots the design draws and their types; a slot it lists but not here (decor) offers nothing. */
  slots: readonly { id: string; type: string }[];
  options?: readonly { id: string; values: readonly string[] }[] | undefined;
}

export interface PrunedCustom {
  /** `custom` without the edits the design does not offer; absent when nothing is left. */
  custom: Dict | undefined;
  slotEdits: number;
  options: number;
}

/**
 * The one rule for what a design change drops of `paper.custom`: edits the new design's slot would
 * refuse on save (`slotEditRefusal`: absent, locked, decor), and option choices it does not have. The ops endpoint prunes with it, the designer's
 * reducer applies it, and the confirm counts with it.
 */
export function pruneCustom(custom: unknown, offer: DesignOffer): PrunedCustom {
  const next: Dict = { ...dictOf(custom) };
  const slots = Object.entries(dictOf(next.slots));
  const typeOf = new Map(offer.slots.map((s) => [s.id, s.type]));
  const keepSlots = slots.filter(([id, edit]) => {
    const type = typeOf.get(id);
    return type !== undefined && slotEditRefusal(type, dictOf(edit)) === undefined;
  });
  const options = Object.entries(dictOf(next.options));
  const keepOptions = options.filter(
    ([key, value]) =>
      !offer.options || offer.options.some((o) => o.id === key && o.values.includes(String(value))),
  );
  if (keepSlots.length > 0) next.slots = Object.fromEntries(keepSlots);
  else delete next.slots;
  if (keepOptions.length > 0) next.options = Object.fromEntries(keepOptions);
  else delete next.options;
  return {
    custom: Object.keys(next).length > 0 ? next : undefined,
    slotEdits: slots.length - keepSlots.length,
    options: options.length - keepOptions.length,
  };
}

/** `paper` with its content edits pruned to what the design offers. */
export function pruneEdits(paper: unknown, offer: DesignOffer): Dict {
  const block: Dict = { ...dictOf(paper) };
  const { custom } = pruneCustom(block.custom, offer);
  if (custom) block.custom = custom;
  else delete block.custom;
  return block;
}
