import {
  Block,
  type BlockRegion,
  type Block as BlockT,
  MAX_BLOCKS_PER_PRINT,
  MAX_BLOCKS_PER_REGION,
  MAX_KEEP,
  MAX_TOMBSTONES,
  type RegionList,
} from '@/passkit/print/blocks/schema.ts';
import { textProblem } from '@/passkit/print/blocks/scope.ts';
import { upgradeBack } from '@/passkit/template/paper-blocks.ts';
import { copy } from '@/shared/designer-ops/apply-pass.ts';
import type { DesignDoc } from '@/shared/designer-ops/doc.ts';
import type { PaperBlockOp } from '@/shared/designer-ops/schema-paper-blocks.ts';

type Dict = Record<string, unknown>;
type Lists = Partial<Record<BlockRegion, RegionList>>;

/** A refused block op: the message names the limit, `code` is stable for the UI. */
export type BlockOpCode =
  | 'BLOCK_REGION_FULL'
  | 'BLOCK_PRINT_FULL'
  | 'BLOCK_KEEP_LIMIT'
  | 'BLOCK_NOT_FOUND'
  | 'BLOCK_INVALID'
  | 'BLOCK_ID_TAKEN';

export class BlockOpError extends Error {
  readonly code: BlockOpCode;
  constructor(code: BlockOpCode, message: string) {
    super(message);
    this.name = 'BlockOpError';
    this.code = code;
  }
}

const textOf = (b: Dict): string | undefined => (typeof b.text === 'string' ? b.text : undefined);

function checkBlock(b: unknown): BlockT {
  const parsed = Block.safeParse(b);
  if (!parsed.success)
    throw new BlockOpError('BLOCK_INVALID', parsed.error.issues[0]?.message ?? 'Invalid block.');
  const text = textOf(parsed.data as Dict);
  const problem = text === undefined ? null : textProblem(text);
  if (problem) throw new BlockOpError('BLOCK_INVALID', problem);
  return parsed.data;
}

const all = (lists: Lists): BlockT[] => Object.values(lists).flatMap((l) => l?.blocks ?? []);

function freshId(taken: ReadonlySet<string>, kind: string): string {
  for (let n = 1; ; n++) if (!taken.has(`${kind}-${n}`)) return `${kind}-${n}`;
}

function locate(lists: Lists, id: string): { region: BlockRegion; index: number } {
  for (const [region, list] of Object.entries(lists) as [BlockRegion, RegionList][]) {
    const index = list.blocks.findIndex((b) => b.id === id);
    if (index >= 0) return { region, index };
  }
  throw new BlockOpError('BLOCK_NOT_FOUND', `No block ${id}.`);
}

function checkKeep(lists: Lists): void {
  if (all(lists).filter((b) => b.keep).length > MAX_KEEP)
    throw new BlockOpError('BLOCK_KEEP_LIMIT', `At most ${MAX_KEEP} blocks can be kept.`);
}

function apply(lists: Lists, o: PaperBlockOp): void {
  switch (o.op) {
    case 'paper-block-add': {
      const list = lists[o.region] ?? { blocks: [] };
      lists[o.region] = list;
      if (list.blocks.length >= MAX_BLOCKS_PER_REGION)
        throw new BlockOpError(
          'BLOCK_REGION_FULL',
          `At most ${MAX_BLOCKS_PER_REGION} blocks here.`,
        );
      const ids = new Set(all(lists).map((b) => b.id));
      if (ids.size >= MAX_BLOCKS_PER_PRINT)
        throw new BlockOpError('BLOCK_PRINT_FULL', `At most ${MAX_BLOCKS_PER_PRINT} blocks.`);
      if (o.block.id !== undefined && ids.has(o.block.id))
        throw new BlockOpError('BLOCK_ID_TAKEN', `Block ${o.block.id} exists.`);
      const block = checkBlock({ ...o.block, id: o.block.id ?? freshId(ids, o.block.kind) });
      list.blocks.splice(Math.min(o.index ?? list.blocks.length, list.blocks.length), 0, block);
      checkKeep(lists);
      return;
    }
    case 'paper-block-remove': {
      const at = locate(lists, o.id);
      const list = lists[at.region] as RegionList;
      const [gone] = list.blocks.splice(at.index, 1) as [BlockT];
      if (gone.from) {
        const removed = [...new Set([...(list.removed ?? []), gone.from])];
        if (removed.length > MAX_TOMBSTONES)
          throw new BlockOpError('BLOCK_INVALID', 'Too many removed blocks.');
        list.removed = removed;
      }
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
      checkKeep(lists);
    }
  }
}

/**
 * Applies one block op to `paper.blocks`. A legacy `paper.back` becomes the `details` list first
 * (03 3.8). Throws `BlockOpError` before anything is written, so a refused op leaves the doc as it was.
 */
export function applyPaperBlockOp(doc: DesignDoc, o: PaperBlockOp): DesignDoc {
  const next = copy(doc);
  const old = next.manifest.paper;
  const paper: Dict =
    old && typeof old === 'object' && !Array.isArray(old)
      ? (old as Dict)
      : { schema: 1, size: 'letter', barcode: 'qr' };
  const blocks = (paper.blocks ?? {}) as { regions?: Lists };
  const lists: Lists = blocks.regions ?? {};
  if (Array.isArray(paper.back) && !lists.details) {
    lists.details = { blocks: upgradeBack(paper.back as never) };
  }
  delete paper.back;
  apply(lists, o);
  paper.blocks = { ...blocks, regions: lists };
  next.manifest.paper = paper;
  return next;
}
