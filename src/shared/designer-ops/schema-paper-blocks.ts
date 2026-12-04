import { z } from 'zod';
import { Block, BlockRegionName } from '@/passkit/print/blocks/schema.ts';
import { Id } from '@/passkit/print/schema-base.ts';

type NewBlockT = DistributiveOmitId<Block> & { id?: string | undefined };
type DistributiveOmitId<T> = T extends unknown ? Omit<T, 'id'> : never;

/** A block to add: the stored shape with the id optional; the op assigns one when absent. */
const NewBlock = z.discriminatedUnion(
  'kind',
  Block.options.map((o) => o.safeExtend({ id: Id.optional() } as never)) as never,
) as unknown as z.ZodType<NewBlockT, NewBlockT>;

const FIXED = new Set(['id', 'kind', 'from', 'fromHash']);

/**
 * Fields of a block an edit may change: every field any kind's own schema declares, read off those
 * schemas (a key two kinds type differently takes both). `null` removes one. Kind, id and the baseline
 * tags never change. The merged block is then checked by its kind's schema, which refuses a field it lacks.
 */
const Patch = (() => {
  const byKey = new Map<string, Set<z.ZodType>>();
  for (const o of Block.options)
    for (const [k, v] of Object.entries(o.shape as Record<string, z.ZodType>))
      if (!FIXED.has(k)) byKey.set(k, (byKey.get(k) ?? new Set()).add(v));
  const shape: Record<string, z.ZodType> = {};
  for (const [k, set] of byKey) {
    const [first, ...more] = [...set];
    const one = more.length === 0 ? (first as z.ZodType) : z.union([first, ...more] as never);
    shape[k] = one.nullable().optional();
  }
  return z.strictObject(shape);
})();

export const PaperBlockSchemas = {
  'paper-block-add': z.strictObject({
    op: z.literal('paper-block-add'),
    region: BlockRegionName,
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
