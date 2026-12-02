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
import { PAPER_SIZES, type PaperSize, stockOf } from '@/passkit/template/paper-sizes.ts';
import { copy } from '@/shared/designer-ops/apply-pass.ts';
import type { DesignDoc } from '@/shared/designer-ops/doc.ts';
import type { PaperBlockOp } from '@/shared/designer-ops/schema-paper-blocks.ts';

type Dict = Record<string, unknown>;
type Lists = Partial<Record<BlockRegion, RegionList>>;

/** The design's own block list per region (03 3.7): where a region's first edit starts from. */
export type Baselines = Partial<Record<BlockRegion, readonly BlockT[]>>;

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

/** The blocks that count toward the limits: those of regions the design draws (all when none is known). */
function counted(lists: Lists, drawn: ReadonlySet<BlockRegion> | undefined): BlockT[] {
  return Object.entries(lists).flatMap(([region, l]) =>
    !drawn || drawn.has(region as BlockRegion) ? (l?.blocks ?? []) : [],
  );
}

function checkKeep(lists: Lists, drawn: ReadonlySet<BlockRegion> | undefined): void {
  if (counted(lists, drawn).filter((b) => b.keep).length > MAX_KEEP)
    throw new BlockOpError('BLOCK_KEEP_LIMIT', `At most ${MAX_KEEP} blocks can be kept.`);
}

function apply(lists: Lists, o: PaperBlockOp, drawn?: ReadonlySet<BlockRegion>): void {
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
      if (counted(lists, drawn).length >= MAX_BLOCKS_PER_PRINT)
        throw new BlockOpError('BLOCK_PRINT_FULL', `At most ${MAX_BLOCKS_PER_PRINT} blocks.`);
      if (o.block.id !== undefined && ids.has(o.block.id))
        throw new BlockOpError('BLOCK_ID_TAKEN', `Block ${o.block.id} exists.`);
      const block = checkBlock({ ...o.block, id: o.block.id ?? freshId(ids, o.block.kind) });
      // Restoring a removed baseline block: its tombstone goes with it.
      if (block.from !== undefined) {
        const removed = list.removed ?? [];
        if (!removed.includes(block.from))
          throw new BlockOpError('BLOCK_INVALID', `Block ${block.from} was not removed.`);
        const rest = removed.filter((x) => x !== block.from);
        if (rest.length > 0) list.removed = rest;
        else delete list.removed;
      }
      list.blocks.splice(Math.min(o.index ?? list.blocks.length, list.blocks.length), 0, block);
      checkKeep(lists, drawn);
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
      checkKeep(lists, drawn);
    }
  }
}

/**
 * What a region holds: its stored list, or the list its first edit would store: a legacy
 * `paper.back` as notes, then the design's baseline, each block tagged `from` its own id.
 */
export function regionView(paper: unknown, region: BlockRegion, baselines: Baselines): RegionList {
  const p = (paper ?? {}) as Dict;
  const stored = (p.blocks as { regions?: Lists } | undefined)?.regions;
  if (stored?.[region]) return stored[region] as RegionList;
  const lead =
    region === legacyRegion(p) && Array.isArray(p.back) ? upgradeBack(p.back as never) : [];
  // Block ids are unique across the print: a baseline id another region stores is re-issued.
  const taken = new Set(all(stored ?? {}).map((b) => b.id));
  const out: BlockT[] = [];
  for (const b of [...lead, ...(baselines[region] ?? []).map((x) => ({ ...x, from: x.id }))]) {
    const id = taken.has(b.id) ? freshId(taken, b.kind) : b.id;
    taken.add(id);
    out.push({ ...b, id });
  }
  return { blocks: out.slice(0, MAX_BLOCKS_PER_REGION) };
}

/** Where a legacy `paper.back` goes (03 3.8): a card's back `details`, a paper page's `info`. */
export function legacyRegion(paper: Dict): BlockRegion {
  const size = paper.size;
  const known = typeof size === 'string' && (PAPER_SIZES as readonly string[]).includes(size);
  return known && stockOf(size as PaperSize) === 'card' ? 'details' : 'info';
}

/** The region the op edits: the one it names, or the one whose baseline holds the block it addresses. */
function targetRegion(
  o: PaperBlockOp,
  baselines: Baselines,
  lists: Lists,
): BlockRegion | undefined {
  if (o.op === 'paper-block-add') return o.region;
  if (all(lists).some((b) => b.id === o.id)) return undefined;
  for (const [region, list] of Object.entries(baselines) as [BlockRegion, readonly BlockT[]][])
    if (list.some((b) => b.id === o.id)) return region;
  return undefined;
}

/**
 * Applies one block op to `paper.blocks`. A legacy `paper.back` becomes the `details` list first
 * (03 3.8), ahead of the baseline. A region with no stored list starts from the design's baseline,
 * each block tagged `from` its own id, so removing one leaves a tombstone and adding it back clears it.
 * Throws `BlockOpError` before anything is written, so a refused op leaves the doc as it was.
 */
export function applyPaperBlockOp(
  doc: DesignDoc,
  o: PaperBlockOp,
  baselines: Baselines = {},
): DesignDoc {
  const next = copy(doc);
  const old = next.manifest.paper;
  const paper: Dict =
    old && typeof old === 'object' && !Array.isArray(old)
      ? (old as Dict)
      : { schema: 1, size: 'letter', barcode: 'qr' };
  const blocks = (paper.blocks ?? {}) as { regions?: Lists };
  const lists: Lists = blocks.regions ?? {};
  const seed = (region: BlockRegion) => {
    if (lists[region]) return;
    const view = regionView({ ...paper, blocks: { regions: lists } }, region, baselines);
    if (view.blocks.length > 0) lists[region] = view;
  };
  if (Array.isArray(paper.back)) seed(legacyRegion(paper));
  const target = targetRegion(o, baselines, lists);
  if (target) seed(target);
  delete paper.back;
  const regions = Object.keys(baselines) as BlockRegion[];
  apply(lists, o, regions.length > 0 ? new Set(regions) : undefined);
  paper.blocks = { ...blocks, regions: lists };
  next.manifest.paper = paper;
  return next;
}
