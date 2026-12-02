import { z } from 'zod';
import {
  BrandPartSchema,
  Dict,
  DraftAssetSchema,
  PaperBackSchema,
  PaperPatchSchema,
  PaperSlotSchema,
  PassStyleSchema,
  SourceSchema,
  TargetSchema,
} from '@/shared/designer-ops/schema-common.ts';
import { PaperBlockSchemas } from '@/shared/designer-ops/schema-paper-blocks.ts';

export const LayoutSchemas = {
  meta: z.strictObject({
    op: z.literal('meta'),
    name: z.string().optional(),
    description: z.string().optional(),
  }),
  style: z.strictObject({ op: z.literal('style'), style: PassStyleSchema }),
  poster: z.strictObject({ op: z.literal('poster'), on: z.boolean() }),
  target: z.strictObject({ op: z.literal('target'), target: TargetSchema }),
  'poster-repair': z.strictObject({ op: z.literal('poster-repair') }),
  'pass-prop': z.strictObject({ op: z.literal('pass-prop'), key: z.string(), value: z.unknown() }),
  'dict-prop': z.strictObject({ op: z.literal('dict-prop'), key: z.string(), value: z.unknown() }),
  display: z.strictObject({
    op: z.literal('display'),
    part: z.enum(['title', 'subtitle']),
    expr: z.string(),
  }),
  barcode: z.strictObject({
    op: z.literal('barcode'),
    settings: z.strictObject({
      enabled: z.boolean(),
      format: z.string(),
      message: SourceSchema,
      altText: SourceSchema,
      staticMessage: z.string(),
      staticAlt: z.string(),
    }),
  }),
  list: z.strictObject({
    op: z.literal('list'),
    key: z.enum(['locations', 'beacons', 'relevantDates']),
    items: z.array(Dict),
  }),
  paper: z.strictObject({ op: z.literal('paper'), patch: PaperPatchSchema }),
  'paper-slot': PaperSlotSchema,
  'paper-back': PaperBackSchema,
  ...PaperBlockSchemas,
  image: z.strictObject({
    op: z.literal('image'),
    slot: z.string(),
    asset: DraftAssetSchema.nullable(),
  }),
  brand: z.strictObject({ op: z.literal('brand'), part: BrandPartSchema, own: z.boolean() }),
} as const;
