/**
 * Design switch (print designs 03 3.7): what a template's stored block lists become when it moves
 * to another design. Pure; the caller passes both designs' baselines and the regions the new
 * design draws. Slot edits and options are the caller's, as today.
 *
 * - A region the new design does not draw is kept whole, not deleted, so switching back restores it.
 * - A region stored from a baseline identical to the new one is kept whole: its tags still hold.
 * - Otherwise: org-own blocks stay in place; a tagged copy that equals the old (or new) baseline
 *   block is untouched and is rebuilt from the new baseline in place, or dropped when the new
 *   baseline has no such block (it is exactly reproducible); a tagged copy that differs is the
 *   org's edit and becomes a free block (`from` cleared). Tombstones are honoured and kept. The new
 *   baseline's other blocks join in baseline order, as an absent region would draw them.
 */
import {
  addBaselineBlock,
  type Baseline,
  type Baselines,
  baselineHash,
  contentHash,
  isUntouched,
  type StoredRegions,
  takenIds,
} from './baseline.ts';
import { BLOCK_REGIONS, type Block, type BlockRegion, type RegionList } from './schema.ts';

export interface SwitchNote {
  /** `PAPER_BLOCK_REGION` (warning): the region is not drawn by the new design; kept, not drawn.
   *  `PAPER_BASELINE` (info): new baseline blocks left as candidates because the region is full. */
  code: 'PAPER_BLOCK_REGION' | 'PAPER_BASELINE';
  region: BlockRegion;
  ids: string[];
}

export interface SwitchResult {
  regions: StoredRegions;
  notes: SwitchNote[];
  /** Ids of edited copies that became the org's own. */
  freed: string[];
  /** Ids of untouched copies the new baseline does not have. */
  dropped: string[];
}

export interface SwitchInput {
  stored: StoredRegions;
  /** The design being left; absent when unknown (every differing copy then counts as an edit). */
  from?: Baselines;
  to: Baselines;
  drawn: ReadonlySet<BlockRegion>;
}

function switchRegion(
  region: BlockRegion,
  list: RegionList,
  oldBase: Baseline | undefined,
  newBase: Baseline,
  taken: Set<string>,
  out: Omit<SwitchResult, 'regions'>,
): RegionList {
  const blocks: Block[] = [];
  for (const b of list.blocks) {
    if (!b.from) {
      blocks.push(b);
      continue;
    }
    const was = oldBase?.find((x) => x.id === b.from);
    const next = newBase.find((x) => x.id === b.from);
    if (!next) {
      // The new design has no such block: an untouched copy is reproducible, an edited one stays as the org's own.
      if (isUntouched(b, was)) out.dropped.push(b.id);
      else {
        const { from: _f, fromHash: _h, ...free } = b;
        blocks.push(free as Block);
        out.freed.push(b.id);
      }
    } else if (isUntouched(b, was, next))
      blocks.push({ ...next, id: b.id, from: next.id, fromHash: contentHash(next) } as Block);
    else blocks.push(b); // an edit stays tagged: the new block is not added beside it
  }
  let cur: RegionList = { ...list, blocks, base: baselineHash(newBase) };
  const left: string[] = [];
  const gone = new Set(list.removed ?? []);
  for (const b of newBase) {
    if (gone.has(b.id) || cur.blocks.some((x) => x.from === b.id)) continue;
    const r = addBaselineBlock(newBase, cur, b.id, taken);
    if (r.ok) cur = r.value;
    else left.push(b.id);
  }
  if (left.length > 0) out.notes.push({ code: 'PAPER_BASELINE', region, ids: left });
  for (const b of cur.blocks) taken.add(b.id);
  return cur;
}

export function switchDesign(input: SwitchInput): SwitchResult {
  const out = { notes: [] as SwitchNote[], freed: [] as string[], dropped: [] as string[] };
  const regions: StoredRegions = {};
  const taken = takenIds(input.stored);
  for (const region of BLOCK_REGIONS) {
    const list = input.stored[region];
    if (!list) continue;
    const next = input.to[region] ?? [];
    if (!input.drawn.has(region)) {
      regions[region] = list;
      out.notes.push({ code: 'PAPER_BLOCK_REGION', region, ids: list.blocks.map((b) => b.id) });
    } else if (list.base === baselineHash(next)) regions[region] = list;
    else {
      for (const b of list.blocks) taken.delete(b.id);
      regions[region] = switchRegion(region, list, input.from?.[region], next, taken, out);
    }
  }
  return { regions, ...out };
}
