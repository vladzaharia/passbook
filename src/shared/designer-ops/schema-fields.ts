import { z } from 'zod';
import { Dict, GroupIdSchema, SourceSchema } from '@/shared/designer-ops/schema-common.ts';

export const FieldSchemas = {
  'field-add': z.strictObject({
    op: z.literal('field-add'),
    group: GroupIdSchema,
    key: z.string().optional(),
  }),
  'field-remove': z.strictObject({ op: z.literal('field-remove'), key: z.string() }),
  'field-move': z.strictObject({
    op: z.literal('field-move'),
    key: z.string(),
    group: GroupIdSchema,
    index: z.number().int(),
  }),
  'field-nudge': z.strictObject({
    op: z.literal('field-nudge'),
    key: z.string(),
    delta: z.union([z.literal(-1), z.literal(1)]),
  }),
  'field-set': z.strictObject({ op: z.literal('field-set'), key: z.string(), patch: Dict }),
  'field-value': z.strictObject({
    op: z.literal('field-value'),
    key: z.string(),
    value: z.string(),
  }),
  'field-key': z.strictObject({ op: z.literal('field-key'), key: z.string(), to: z.string() }),
  'field-source': z.strictObject({
    op: z.literal('field-source'),
    key: z.string(),
    source: SourceSchema,
    optional: z.boolean(),
  }),
  'field-link': z.strictObject({
    op: z.literal('field-link'),
    key: z.string(),
    on: z.boolean(),
    optional: z.boolean(),
  }),
} as const;
