import { z } from 'zod';
import { BLOCK_SIZES, Block, BlockRegionName, EMPHASIS } from '@/passkit/print/blocks/schema.ts';
import { Id } from '@/passkit/print/schema-base.ts';

/** The regions S1 stores: the card back's `details` and the paper's `info`. */
export const BLOCK_OP_REGIONS = ['details', 'info'] as const;
export type BlockOpRegion = (typeof BLOCK_OP_REGIONS)[number];
const Region = z.enum(BLOCK_OP_REGIONS);

type NewBlockT = DistributiveOmitId<Block> & { id?: string | undefined };
type DistributiveOmitId<T> = T extends unknown ? Omit<T, 'id'> : never;

/** A block to add: the stored shape with the id optional; the op assigns one when absent. */
const NewBlock = z.discriminatedUnion(
  'kind',
  Block.options.map((o) => o.safeExtend({ id: Id.optional() } as never)) as never,
) as unknown as z.ZodType<NewBlockT, NewBlockT>;

/** Fields of a block an edit may change; `null` removes one. Kind and id never change. */
const Patch = z.strictObject({
  text: z.string().nullable().optional(),
  title: z.string().nullable().optional(),
  label: z.string().nullable().optional(),
  size: z.enum(BLOCK_SIZES).nullable().optional(),
  align: z.enum(['left', 'center', 'right']).nullable().optional(),
  emphasis: z.enum(EMPHASIS).nullable().optional(),
  lines: z.number().nullable().optional(),
  weight: z
    .union([z.literal(1), z.literal(2)])
    .nullable()
    .optional(),
  keep: z.literal(true).nullable().optional(),
});

export const PaperBlockSchemas = {
  'paper-block-add': z.strictObject({
    op: z.literal('paper-block-add'),
    region: Region,
    block: NewBlock,
    index: z.number().int().min(0).optional(),
  }),
  'paper-block-remove': z.strictObject({ op: z.literal('paper-block-remove'), id: Id }),
  'paper-block-nudge': z.strictObject({
    op: z.literal('paper-block-nudge'),
    id: Id,
    delta: z.union([z.literal(-1), z.literal(1)]),
  }),
  'paper-block-set': z.strictObject({ op: z.literal('paper-block-set'), id: Id, patch: Patch }),
  /** Within a face: another region of it, or another place in the same one. */
  'paper-block-move': z.strictObject({
    op: z.literal('paper-block-move'),
    id: Id,
    region: BlockRegionName,
    index: z.number().int().min(0),
  }),
  'paper-block-duplicate': z.strictObject({ op: z.literal('paper-block-duplicate'), id: Id }),
  /** `baseline`: the design's blocks again, removed ones back; `design`: drop the stored list. */
  'paper-region-reset': z.strictObject({
    op: z.literal('paper-region-reset'),
    region: BlockRegionName,
    to: z.enum(['baseline', 'design']),
  }),
} as const;

export type PaperBlockOp = z.infer<(typeof PaperBlockSchemas)[keyof typeof PaperBlockSchemas]>;
