import { removeBlock, resetRegion } from '@/passkit/print/blocks/baseline.ts';
import {
  type BlockRegion,
  type Block as BlockT,
  MAX_BLOCKS_PER_PRINT,
  MAX_BLOCKS_PER_REGION,
  type RegionList,
} from '@/passkit/print/blocks/schema.ts';
import {
  type Baselines,
  BlockOpError,
  checkAdmit,
  checkCap,
  checkKeep,
  counted,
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

type MoreOp = Extract<
  PaperBlockOp,
  { op: 'paper-block-move' | 'paper-block-duplicate' | 'paper-region-reset' }
>;

/** The regions an op touches: the ones that need their baseline stored (or upgraded) first. */
export function regionsOf(o: PaperBlockOp, baselines: Baselines, lists: Lists): BlockRegion[] {
  if (o.op === 'paper-block-add' || o.op === 'paper-region-reset') return [o.region];
  const held = Object.entries(lists).find(([, l]) => l?.blocks.some((b) => b.id === o.id));
  const home =
    held?.[0] ?? Object.entries(baselines).find(([, list]) => list.some((b) => b.id === o.id))?.[0];
  const from = home ? [home as BlockRegion] : [];
  return o.op === 'paper-block-move' ? [...from, o.region] : from;
}

function checkRoom(lists: Lists, region: BlockRegion, drawn: ReadonlySet<BlockRegion> | undefined) {
  if ((lists[region]?.blocks.length ?? 0) > MAX_BLOCKS_PER_REGION)
    throw new BlockOpError('BLOCK_REGION_FULL', `At most ${MAX_BLOCKS_PER_REGION} blocks here.`);
  if (counted(lists, drawn).length > MAX_BLOCKS_PER_PRINT)
    throw new BlockOpError('BLOCK_PRINT_FULL', `At most ${MAX_BLOCKS_PER_PRINT} blocks.`);
}

function undrawn(region: BlockRegion, drawn: ReadonlySet<BlockRegion> | undefined): void {
  if (drawn && !drawn.has(region))
    throw new BlockOpError('PAPER_BLOCK_REGION', `This design does not draw ${region}.`);
}

export function applyRegionOp(
  lists: Lists,
  o: MoreOp | PaperBlockOp,
  drawn: ReadonlySet<BlockRegion> | undefined,
  baselines: Baselines,
  faces: RegionFaces,
  strip = false,
  rules?: RegionRules,
): void {
  switch (o.op) {
    case 'paper-block-move': {
      const at = locate(lists, o.id);
      if (at.region === o.region) {
        const blocks = (lists[at.region] as RegionList).blocks;
        const [b] = blocks.splice(at.index, 1) as [BlockT];
        blocks.splice(Math.min(o.index, blocks.length), 0, b);
        return;
      }
      undrawn(o.region, drawn);
      const from = faces[at.region];
      if (from === undefined || from !== faces[o.region])
        throw new BlockOpError('BLOCK_CROSS_FACE', 'A block stays on its face.');
      const src = lists[at.region] as RegionList;
      const b = src.blocks[at.index] as BlockT;
      checkAdmit(o.region, b.kind, drawn, faces, strip, rules);
      // A design block that leaves home is removed there (tombstone) and arrives as the org's own.
      let moved = b;
      if (b.from) {
        const r = removeBlock(src, b.id);
        if (!r.ok) throw refused(r);
        lists[at.region] = r.value;
        const { from: _f, fromHash: _h, ...own } = b;
        moved = { ...own, id: freshId(reservedIds(lists, baselines), b.kind) } as BlockT;
      } else src.blocks.splice(at.index, 1);
      const dest = lists[o.region] ?? { blocks: [] };
      lists[o.region] = dest;
      dest.blocks.splice(Math.min(o.index, dest.blocks.length), 0, moved);
      checkRoom(lists, o.region, drawn);
      checkCap(lists, o.region, rules);
      checkKeep(lists, drawn, faces);
      return;
    }
    case 'paper-block-duplicate': {
      const at = locate(lists, o.id);
      const list = lists[at.region] as RegionList;
      const src = list.blocks[at.index] as BlockT;
      const { from: _f, fromHash: _h, keep: _k, ...rest } = src;
      checkAdmit(at.region, src.kind, drawn, faces, strip, rules);
      const id = freshId(reservedIds(lists, baselines), src.kind);
      list.blocks.splice(at.index + 1, 0, { ...rest, id } as BlockT);
      checkRoom(lists, at.region, drawn);
      checkCap(lists, at.region, rules);
      checkKeep(lists, drawn, faces);
      return;
    }
    case 'paper-region-reset': {
      undrawn(o.region, drawn);
      if (o.to === 'design') {
        delete lists[o.region];
        return;
      }
      const baseline = baselines[o.region];
      if (!baseline) throw new BlockOpError('BLOCK_INVALID', 'Reset needs the design loaded.');
      const r = resetRegion(baseline, lists[o.region], idSpace(lists, baselines, o.region));
      if (!r.ok) throw refused(r);
      lists[o.region] = r.value.list;
      checkRoom(lists, o.region, drawn);
      checkCap(lists, o.region, rules);
      checkKeep(lists, drawn, faces);
    }
  }
}
