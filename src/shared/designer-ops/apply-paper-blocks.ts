import {
  addBaselineBlock,
  baselineHash,
  baselineStatus,
  contentHash,
  materialise,
  removeBlock,
  sameBlock,
} from '@/passkit/print/blocks/baseline.ts';
import {
  type BlockRegion,
  type Block as BlockT,
  MAX_BLOCKS_PER_PRINT,
  MAX_BLOCKS_PER_REGION,
  type RegionList,
} from '@/passkit/print/blocks/schema.ts';
import { upgradeBack } from '@/passkit/template/paper-blocks.ts';
import {
  PAPER_SIZES,
  PAPER_SPECS,
  type PaperSize,
  stockOf,
} from '@/passkit/template/paper-sizes.ts';
import { applyRegionOp, regionsOf } from '@/shared/designer-ops/apply-paper-block-more.ts';
import { copy } from '@/shared/designer-ops/apply-pass.ts';
import type { DesignDoc } from '@/shared/designer-ops/doc.ts';
import {
  type Baselines,
  BlockOpError,
  checkAdmit,
  checkBlock,
  checkCap,
  checkInvariant,
  checkKeep,
  counted,
  type Dict,
  freshId,
  idSpace,
  type Lists,
  locate,
  type RegionFaces,
  type RegionRules,
  refused,
  reservedIds,
} from '@/shared/designer-ops/paper-block-lists.ts';
import type { PaperBlockOp } from '@/shared/designer-ops/schema-paper-blocks.ts';

export {
  type Baselines,
  type BlockOpCode,
  BlockOpError,
  type RegionFaces,
  type RegionRule,
  type RegionRules,
} from '@/shared/designer-ops/paper-block-lists.ts';

function apply(
  lists: Lists,
  o: PaperBlockOp,
  drawn: ReadonlySet<BlockRegion> | undefined,
  baselines: Baselines,
  faces: RegionFaces,
  strip: boolean,
  rules?: RegionRules,
): void {
  switch (o.op) {
    case 'paper-block-add': {
      checkAdmit(o.region, o.block.kind, drawn, faces, strip, rules);
      const list = lists[o.region] ?? { blocks: [] };
      lists[o.region] = list;
      if (list.blocks.length >= MAX_BLOCKS_PER_REGION)
        throw new BlockOpError(
          'BLOCK_REGION_FULL',
          `At most ${MAX_BLOCKS_PER_REGION} blocks here.`,
        );
      const ids = reservedIds(lists, baselines);
      const taken = idSpace(lists, baselines);
      if (counted(lists, drawn).length >= MAX_BLOCKS_PER_PRINT)
        throw new BlockOpError('BLOCK_PRINT_FULL', `At most ${MAX_BLOCKS_PER_PRINT} blocks.`);
      if (o.block.id !== undefined && taken.has(o.block.id))
        throw new BlockOpError('BLOCK_ID_TAKEN', `Block ${o.block.id} exists.`);
      const { fromHash: _h, ...given } = o.block as Dict;
      const block = checkBlock({ ...given, id: o.block.id ?? freshId(ids, o.block.kind) });
      // Restoring a removed baseline block: the design's block returns, its tombstone clears.
      if (block.from !== undefined) {
        if (!(list.removed ?? []).includes(block.from))
          throw new BlockOpError('BLOCK_INVALID', `Block ${block.from} was not removed.`);
        const baseline = baselines[o.region];
        if (!baseline)
          throw new BlockOpError(
            'PAPER_BASELINE_UNKNOWN',
            `The design has no block ${block.from}.`,
          );
        const r = addBaselineBlock(baseline, list, block.from, idSpace(lists, baselines, o.region));
        if (!r.ok) throw refused(r);
        lists[o.region] = r.value;
      } else {
        const { from: _f, ...own } = block;
        list.blocks.splice(
          Math.min(o.index ?? list.blocks.length, list.blocks.length),
          0,
          own as BlockT,
        );
      }
      checkCap(lists, o.region, rules);
      checkKeep(lists, drawn, faces);
      return;
    }
    case 'paper-block-remove': {
      const at = locate(lists, o.id);
      const r = removeBlock(lists[at.region] as RegionList, o.id);
      if (!r.ok) throw refused(r);
      lists[at.region] = r.value;
      return;
    }
    case 'paper-block-nudge': {
      const at = locate(lists, o.id);
      const blocks = (lists[at.region] as RegionList).blocks;
      const to = at.index + o.delta;
      if (to < 0 || to >= blocks.length) return;
      const [b] = blocks.splice(at.index, 1) as [BlockT];
      blocks.splice(to, 0, b);
      return;
    }
    case 'paper-block-set': {
      const at = locate(lists, o.id);
      const blocks = (lists[at.region] as RegionList).blocks;
      const next: Dict = { ...(blocks[at.index] as Dict) };
      for (const [k, v] of Object.entries(o.patch)) {
        if (v === null || v === undefined) delete next[k];
        else next[k] = v;
      }
      blocks[at.index] = checkBlock(next);
      checkKeep(lists, drawn, faces);
      return;
    }
    default:
      applyRegionOp(lists, o, drawn, baselines, faces, strip, rules);
  }
}

/**
 * What a region holds: its stored list, or the list its first edit would store: a legacy
 * `paper.back` as notes, then the design's baseline materialised (`from`, `fromHash`, `base`).
 */
export function regionView(paper: unknown, region: BlockRegion, baselines: Baselines): RegionList {
  const p = (paper ?? {}) as Dict;
  const stored = (p.blocks as { regions?: Lists } | undefined)?.regions;
  if (stored?.[region]) return stored[region] as RegionList;
  const lead =
    region === legacyRegion(p) && Array.isArray(p.back) ? upgradeBack(p.back as never) : [];
  // Block ids are unique across the print: a baseline id another region stores is re-issued.
  const taken = idSpace((stored ?? {}) as Lists, baselines, region);
  const own: BlockT[] = lead.map((b) => {
    const id = taken.has(b.id) ? freshId(taken, b.kind) : b.id;
    taken.add(id);
    return { ...b, id };
  });
  const base = baselines[region];
  const m = materialise(base ?? [], taken);
  return {
    blocks: [...own, ...m.blocks].slice(0, MAX_BLOCKS_PER_REGION),
    ...(base ? { base: m.base } : {}),
  };
}

/** Where a legacy `paper.back` goes (03 3.8): a card's back `details`, a paper page's `info`. */
export function legacyRegion(paper: Dict): BlockRegion {
  const size = paper.size;
  const known = typeof size === 'string' && (PAPER_SIZES as readonly string[]).includes(size);
  return known && stockOf(size as PaperSize) === 'card' ? 'details' : 'info';
}

/**
 * A region stored by the older ops has no `base`, and its copies no `fromHash`. An edit upgrades
 * it: an untouched copy gets its `fromHash`, and the region its `base` when the design has not
 * changed since. An edited copy and a changed baseline stay as they were: nothing is accepted silently.
 */
function upgrade(list: RegionList, baseline: readonly BlockT[]): RegionList {
  if (list.base !== undefined) return list;
  const state = baselineStatus(baseline, list).state;
  const blocks = list.blocks.map((b) => {
    const ref = b.from ? baseline.find((x) => x.id === b.from) : undefined;
    return !b.fromHash && ref && sameBlock(b, ref) ? { ...b, fromHash: contentHash(b) } : b;
  });
  return { ...list, blocks, ...(state === 'changed' ? {} : { base: baselineHash(baseline) }) };
}

/**
 * Applies one block op to `paper.blocks`. A legacy `paper.back` becomes the `details` list first
 * (03 3.8), ahead of the baseline. A region the op touches with no stored list starts from the
 * design's baseline, tagged and hashed, so removing one leaves a tombstone and the merge sees it;
 * a region stored by the older ops is upgraded. Throws `BlockOpError` before anything is written.
 */
export function applyPaperBlockOp(
  doc: DesignDoc,
  o: PaperBlockOp,
  baselines: Baselines = {},
  faces: RegionFaces = {},
  rules?: RegionRules,
): DesignDoc {
  const next = copy(doc);
  const old = next.manifest.paper;
  const paper: Dict =
    old && typeof old === 'object' && !Array.isArray(old)
      ? (old as Dict)
      : { schema: 1, size: 'letter', barcode: 'qr' };
  const blocks = (paper.blocks ?? {}) as { regions?: Lists };
  const lists: Lists = blocks.regions ?? {};
  const prepare = (region: BlockRegion) => {
    const base = baselines[region];
    if (lists[region]) {
      if (base) lists[region] = upgrade(lists[region] as RegionList, base);
      return;
    }
    const view = regionView({ ...paper, blocks: { regions: lists } }, region, baselines);
    if (view.blocks.length > 0 || base) lists[region] = view;
  };
  if (Array.isArray(paper.back)) prepare(legacyRegion(paper));
  for (const region of regionsOf(o, baselines, lists)) prepare(region);
  delete paper.back;
  const regions = Object.keys(baselines) as BlockRegion[];
  apply(
    lists,
    o,
    regions.length > 0 ? new Set(regions) : undefined,
    baselines,
    faces,
    PAPER_SPECS[paper.size as PaperSize]?.layout === 'strip',
    rules,
  );
  checkInvariant(lists, baselines);
  if (Object.keys(lists).length > 0) paper.blocks = { ...blocks, regions: lists };
  else delete paper.blocks;
  next.manifest.paper = paper;
  return next;
}
