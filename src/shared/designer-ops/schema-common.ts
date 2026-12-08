import { z } from 'zod';
import { Id } from '@/passkit/print/schema-base.ts';
import { BRAND_PARTS } from '@/passkit/template/brand.ts';
import { EXTRA_SCHEMAS, SlotEdit } from '@/passkit/template/paper-extras.ts';
import { PAPER_BARCODES, PAPER_INKS, PAPER_KINDS } from '@/passkit/template/paper-schema.ts';
import { PAPER_SHEETS, PAPER_SIZES } from '@/passkit/template/paper-sizes.ts';
import { PASS_STYLES, type PassStyle } from '@/passkit/types.ts';

/** A JSON object whose members the op does not constrain; the document validators run after the op. */
export const Dict = z.record(z.string(), z.unknown());

export const PassStyleSchema = z.enum(PASS_STYLES as unknown as [PassStyle, ...PassStyle[]]);
export const TargetSchema = z.enum(['legacy', 'poster']);
export const GroupIdSchema = z.enum([
  'headerFields',
  'primaryFields',
  'secondaryFields',
  'auxiliaryFields',
  'additionalInfoFields',
  'footerFields',
  'backFields',
]);
export const BrandPartSchema = z.enum(BRAND_PARTS);

export const SourceSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('static') }),
  z.strictObject({ kind: z.literal('input'), name: z.string() }),
  z.strictObject({ kind: z.literal('expr'), expr: z.string() }),
  z.strictObject({ kind: z.literal('scanCode') }),
  z.strictObject({ kind: z.literal('quadCode') }),
]);

export const DraftAssetSchema = z.strictObject({
  name: z.string(),
  slot: z.string(),
  scale: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  size: z.number(),
  width: z.number().optional(),
  height: z.number().optional(),
  sha1: z.string().optional(),
  upload: z.string().optional(),
});

export const ChoiceOptionSchema = z.strictObject({ value: z.string(), label: z.string() });

export const INPUT_KINDS = [
  'text',
  'textarea',
  'number',
  'boolean',
  'datetime',
  'email',
  'url',
  'choice',
  'list',
] as const;

export const InputSpecSchema = z.strictObject({
  name: z.string(),
  label: z.string(),
  type: z.enum(INPUT_KINDS),
  required: z.boolean(),
  default: z.string(),
  sample: z.string(),
  options: z.array(ChoiceOptionSchema).optional(),
});

export const PaperPatchSchema = z.union([
  z.null(),
  z.strictObject({
    size: z.enum(PAPER_SIZES).optional(),
    sheet: z.enum(PAPER_SHEETS).nullable().optional(),
    barcode: z.enum(PAPER_BARCODES).optional(),
    fields: z.array(z.string()).optional(),
    terms: z.string().optional(),
    holder: z.boolean().optional(),
    effectiveKind: z.enum(PAPER_KINDS).optional(),
    kind: z.enum(PAPER_KINDS).nullable().optional(),
    ink: z.enum(PAPER_INKS).optional(),
    fold: z.boolean().optional(),
    bring: z.string().optional(),
    buddy: z.boolean().optional(),
    design: EXTRA_SCHEMAS.design.nullable().optional(),
    faces: EXTRA_SCHEMAS.faces.nullable().optional(),
    punch: EXTRA_SCHEMAS.punch.nullable().optional(),
    palette: EXTRA_SCHEMAS.palette.nullable().optional(),
    art: EXTRA_SCHEMAS.art.nullable().optional(),
    logo: EXTRA_SCHEMAS.logo.nullable().optional(),
    add: EXTRA_SCHEMAS.add.nullable().optional(),
    /** The design's chosen options, `custom.options`. */
    options: EXTRA_SCHEMAS.custom.shape.options.nullable().optional(),
  }),
]);

export const PaperSlotSchema = z.strictObject({
  op: z.literal('paper-slot'),
  slot: Id,
  edit: SlotEdit.nullable(),
});
export const PaperBackSchema = z.strictObject({
  op: z.literal('paper-back'),
  blocks: EXTRA_SCHEMAS.back,
});
