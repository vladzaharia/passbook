import { resetRegion, takenIds } from '@/passkit/print/blocks/baseline.ts';
import {
  type BlockRegion,
  type Block as BlockT,
  MAX_BLOCKS_PER_PRINT,
  MAX_BLOCKS_PER_REGION,
  type RegionList,
} from '@/passkit/print/blocks/schema.ts';
import {
  all,
  type Baselines,
  BlockOpError,
  checkKeep,
  counted,
  freshId,
  type Lists,
  locate,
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

/** On a card the front holds `lead` alone; every other region is on the back. Paper has one face. */
const faceOf = (region: BlockRegion, card: boolean): string =>
  card && region === 'lead' ? 'front' : 'back';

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
  card: boolean,
): void {
  switch (o.op) {
    case 'paper-block-move': {
      const at = locate(lists, o.id);
      if (faceOf(at.region, card) !== faceOf(o.region, card))
        throw new BlockOpError('BLOCK_CROSS_FACE', 'A block stays on its face.');
      undrawn(o.region, drawn);
      const src = lists[at.region] as RegionList;
      const [b] = src.blocks.splice(at.index, 1) as [BlockT];
      if (at.region === o.region) {
        src.blocks.splice(Math.min(o.index, src.blocks.length), 0, b);
        return;
      }
      // A baseline block that leaves its region is removed there; it arrives as the org's own.
      if (b.from) src.removed = [...new Set([...(src.removed ?? []), b.from])];
      const { from: _f, fromHash: _h, ...own } = b;
      const dest = lists[o.region] ?? { blocks: [] };
      lists[o.region] = dest;
      dest.blocks.splice(Math.min(o.index, dest.blocks.length), 0, own as BlockT);
      checkRoom(lists, o.region, drawn);
      return;
    }
    case 'paper-block-duplicate': {
      const at = locate(lists, o.id);
      const list = lists[at.region] as RegionList;
      const src = list.blocks[at.index] as BlockT;
      const { from: _f, fromHash: _h, keep: _k, ...rest } = src;
      const id = freshId(new Set(all(lists).map((b) => b.id)), src.kind);
      list.blocks.splice(at.index + 1, 0, { ...rest, id } as BlockT);
      checkRoom(lists, at.region, drawn);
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
      const r = resetRegion(baseline, lists[o.region], takenIds(lists, o.region));
      if (!r.ok) throw new BlockOpError(r.code, r.message);
      lists[o.region] = r.value.list;
      checkRoom(lists, o.region, drawn);
      checkKeep(lists, drawn);
    }
  }
}
