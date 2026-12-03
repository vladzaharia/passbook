/**
 * Print blocks (print designs 03 3.3, 3.8): the ordered content an org adds to a design's regions.
 * S1a: `heading`, `note`, `field` and `divider` in the card back's `details` and paper `info`.
 */
import { z } from 'zod';
import { Id } from '../schema-base.ts';

export const BLOCK_REGIONS = ['lead', 'details', 'stub', 'info', 'cutout', 'foot'] as const;
export type BlockRegion = (typeof BLOCK_REGIONS)[number];
export const BlockRegionName = z.enum(BLOCK_REGIONS);

export const MAX_BLOCKS_PER_REGION = 8;
export const MAX_BLOCKS_PER_PRINT = 24;
/** Fitting honours this many `keep` blocks per print; a document may carry more, and the extras can be dropped. */
export const MAX_KEEP = 3;
export const MAX_BLOCK_TEXT = 500;
export const MAX_BLOCK_TITLE = 40;
export const MAX_TOMBSTONES = 16;

export const BLOCK_SIZES = ['xs', 's', 'm', 'l', 'xl'] as const;
export type BlockSize = (typeof BLOCK_SIZES)[number];
const Size = z.enum(BLOCK_SIZES);
const Align = z.enum(['left', 'center', 'right']);
export const EMPHASIS = ['plain', 'strong', 'accent', 'band'] as const;
const Emphasis = z.enum(EMPHASIS);
const Text = z.string().trim().min(1).max(MAX_BLOCK_TEXT);
const Label = z.string().trim().min(1).max(MAX_BLOCK_TITLE);

const common = {
  /** Addresses the block for ops and fit events; unique per print. */
  id: Id,
  /** The baseline block this was stored from (03 3.7). */
  from: Id.optional(),
  /** Fitting never drops a `keep` block. */
  keep: z.literal(true).optional(),
};

export const Block = z.discriminatedUnion('kind', [
  z.strictObject({
    ...common,
    kind: z.literal('heading'),
    text: Text,
    size: Size.optional(),
    align: Align.optional(),
  }),
  z.strictObject({
    ...common,
    kind: z.literal('note'),
    title: Label.optional(),
    text: Text,
    size: Size.optional(),
    emphasis: Emphasis.optional(),
    align: Align.optional(),
    lines: z.number().int().min(1).max(6).optional(),
  }),
  z.strictObject({
    ...common,
    kind: z.literal('field'),
    label: Label,
    text: Text,
    size: Size.optional(),
    emphasis: Emphasis.optional(),
  }),
  z.strictObject({
    ...common,
    kind: z.literal('divider'),
    weight: z.union([z.literal(1), z.literal(2)]).optional(),
  }),
]);
export type Block = z.infer<typeof Block>;
export type BlockKind = Block['kind'];
/** The one list of kinds, read off the union: a kind added to `Block` is a kind regions can allow (R1b adds more). */
export const BLOCK_KINDS = Block.options.map((o) => o.shape.kind.value) as readonly BlockKind[];
export const BlockKindName = z.enum(BLOCK_KINDS as [BlockKind, ...BlockKind[]]);

const uniqueIds = (blocks: readonly Block[]) =>
  new Set(blocks.map((b) => b.id)).size === blocks.length;

export const RegionList = z.strictObject({
  blocks: z.array(Block).max(MAX_BLOCKS_PER_REGION).refine(uniqueIds, 'duplicate block id'),
  /** Baseline ids the org removed; a rebuild never brings them back. */
  removed: z.array(Id).max(MAX_TOMBSTONES).optional(),
  /** Hash of the baseline this list was stored from. */
  base: z
    .string()
    .regex(/^[a-f0-9]{16}$/)
    .optional(),
});
export type RegionList = z.infer<typeof RegionList>;

/** The `paper.blocks` key: ids are unique across the print, at most 24 blocks. */
export const BlocksExtra = z
  .strictObject({ regions: z.partialRecord(BlockRegionName, RegionList) })
  .refine((b) => {
    const all = Object.values(b.regions).flatMap((r) => r?.blocks ?? []);
    return all.length <= MAX_BLOCKS_PER_PRINT && uniqueIds(all);
  }, 'too many blocks or a duplicate id');
export type BlocksExtra = z.infer<typeof BlocksExtra>;

/** Stored block lists by region, as the engine takes them. */
export type BlockLists = Partial<Record<BlockRegion, readonly Block[]>>;
