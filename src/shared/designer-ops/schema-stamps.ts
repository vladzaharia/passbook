import { z } from 'zod';
import { DraftAssetSchema } from '@/shared/designer-ops/schema-common.ts';

const ArtSlotSchema = z.enum(['filled', 'empty', 'reward', 'rewardEarned']);

export const StampSchemas = {
  'stamps-add': z.strictObject({
    op: z.literal('stamps-add'),
    art: z.partialRecord(ArtSlotSchema, DraftAssetSchema),
  }),
  'stamps-goal': z.strictObject({ op: z.literal('stamps-goal'), goal: z.number() }),
  'stamps-set': z.strictObject({
    op: z.literal('stamps-set'),
    patch: z.strictObject({
      tilt: z.boolean().optional(),
      keepReady: z.boolean().optional(),
      maximum: z.number().optional(),
    }),
  }),
  'stamps-art': z.strictObject({
    op: z.literal('stamps-art'),
    slot: ArtSlotSchema,
    asset: DraftAssetSchema.nullable(),
  }),
  'stamps-input': z.strictObject({ op: z.literal('stamps-input'), input: z.string() }),
  'counter-add': z.strictObject({ op: z.literal('counter-add'), label: z.string() }),
  'counter-set': z.strictObject({
    op: z.literal('counter-set'),
    id: z.string(),
    patch: z.strictObject({
      label: z.string().optional(),
      size: z.number().optional(),
      input: z.string().optional(),
      tilt: z.boolean().optional(),
    }),
  }),
  'counter-remove': z.strictObject({ op: z.literal('counter-remove'), id: z.string() }),
  'counter-scan': z.strictObject({
    op: z.literal('counter-scan'),
    id: z.string(),
    kind: z.enum(['use', 'refill']),
    on: z.boolean(),
  }),
} as const;
