import { z } from 'zod';
import { Dict, InputSpecSchema } from '@/shared/designer-ops/schema-common.ts';

export const InputSchemas = {
  'input-add': z.strictObject({ op: z.literal('input-add'), spec: InputSpecSchema }),
  'input-set': z.strictObject({
    op: z.literal('input-set'),
    name: z.string(),
    patch: InputSpecSchema.partial(),
  }),
  'input-remove': z.strictObject({ op: z.literal('input-remove'), name: z.string() }),
  'sample-set': z.strictObject({ op: z.literal('sample-set'), sample: Dict }),
  'input-move': z.strictObject({
    op: z.literal('input-move'),
    name: z.string(),
    to: z.number().int(),
  }),
} as const;
