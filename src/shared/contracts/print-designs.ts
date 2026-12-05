import { z } from 'zod';
import {
  Block,
  BlockKindName,
  BlockRegionName,
  MAX_BLOCKS_PER_REGION,
} from '../../passkit/print/blocks/schema.ts';
import { PRINT_NEEDS } from '../../passkit/print/roles.ts';
import { Binding, Id } from '../../passkit/print/schema-base.ts';
import {
  MAX_BACK_BLOCKS,
  MAX_BACK_TEXT,
  MAX_CUSTOM_SLOTS,
} from '../../passkit/template/paper-extras.ts';
import { PAPER_KINDS } from '../../passkit/template/paper-schema.ts';
import { PAPER_SIZES } from '../../passkit/template/paper-sizes.ts';
import { IdSchema } from './common.ts';

const MAX_OPTIONS = 16;

export const CALIBRATION_SIZES = ['cr80', 'cr80p'] as const;

export const CalibrationQuerySchema = z.object({
  size: z.enum(CALIBRATION_SIZES).describe('cr80 is landscape, cr80p portrait.'),
});
export type CalibrationQuery = z.infer<typeof CalibrationQuerySchema>;

export const CalibrationParamsSchema = z.strictObject({ orgId: IdSchema });

const HEX = /^#[0-9A-Fa-f]{6}$/;
const ID_PATTERN = /^[a-z][a-z0-9-]{0,63}$/;
const NeedsQuery = z
  .string()
  .max(200)
  .transform((v) => v.split(',').filter(Boolean))
  .pipe(z.array(z.enum(PRINT_NEEDS)).max(PRINT_NEEDS.length));

/** The designs that fit a template, in picker order: its signature first, then what it offers, then the rest. */
export const PrintDesignListQuerySchema = z.object({
  templateId: IdSchema.optional().describe(
    "One of the org's templates. The blueprint, kind, size and what it has come from it; `kind` and `size` override.",
  ),
  kind: z
    .enum(PAPER_KINDS)
    .optional()
    .describe('The ticket class the template prints as. Required without `templateId`.'),
  size: z
    .enum(PAPER_SIZES)
    .optional()
    .describe('The paper or card size. Required without `templateId`.'),
  blueprint: z
    .string()
    .regex(ID_PATTERN)
    .optional()
    .describe(
      'The full blueprint slug, `starter-` included, such as `starter-event-ticket`. Its signature design comes first.',
    ),
  has: NeedsQuery.optional().describe(
    'Comma list of what the template provides (photo, logo, seat, ...). A design that needs more is left out.',
  ),
});
export type PrintDesignListQuery = z.infer<typeof PrintDesignListQuerySchema>;

export const PrintDesignIdParamsSchema = z.strictObject({
  orgId: IdSchema,
  id: z.string().min(1).max(64).describe('A design id or one of its retired aliases.'),
});

export const PrintDesignGetQuerySchema = z.object({
  size: z.enum(PAPER_SIZES).optional().describe('Adds the slots of each face at this size.'),
  faces: z
    .enum(['both', 'front'])
    .optional()
    .describe('Card sizes: `front` reads the solo face, as the template prints it.'),
});

export const PrintDesignOptionSchema = z.object({
  id: z.string(),
  values: z.array(z.string()),
  default: z.string(),
});

export const PrintDesignSummarySchema = z.object({
  id: z.string(),
  aliases: z.array(z.string()),
  name: z.string(),
  /** A signature belongs to a blueprint; the picker badges it. */
  signature: z.boolean(),
  kinds: z.array(z.enum(PAPER_KINDS)),
  /** Blueprints that list it; with `only` they are the only ones that may use it. */
  blueprints: z.array(z.string()),
  only: z.boolean(),
  needs: z.array(z.enum(PRINT_NEEDS)),
  sizes: z.array(z.enum(PAPER_SIZES)).describe('Sizes it has a frame for.'),
  /** Signatures only: the alternates its picker shows next. */
  offers: z.array(z.string()),
  options: z.array(PrintDesignOptionSchema),
  mono: z.enum(['native', 'derived']).nullable(),
  rank: z.number().int(),
});
export type PrintDesignSummary = z.infer<typeof PrintDesignSummarySchema>;

export const PrintDesignListResponseSchema = z.object({
  designs: z.array(PrintDesignSummarySchema),
  total: z.number().int(),
});

export const PrintDesignSlotSchema = z.object({
  id: z.string(),
  type: z.string(),
  face: z.enum(['front', 'back', 'solo']),
  /** The role or field the design binds it to; absent for a slot that draws no content. */
  bind: z.record(z.string(), z.unknown()).nullable(),
  /** What a person calls it: "Terms", "Code", "Footer". Plain data, never the raw id. */
  label: z.string(),
  /** Reading order on its face, top to bottom then left to right, from 0. */
  order: z.number().int(),
  /** The door code, pass code and footer: shown with no controls; `paper-slot` refuses them. */
  locked: z.boolean(),
  /** Content the org may hide: not locked. */
  hideable: z.boolean(),
  /** False for a locked slot: `paper-slot` refuses an edit of it. */
  editable: z.boolean(),
});

export const PrintDesignDetailSchema = PrintDesignSummarySchema.extend({
  defaultFor: z.array(z.object({ kind: z.enum(PAPER_KINDS), format: z.string() })),
  /** With `size`: what each face draws there, parts expanded. These are the ids `paper-slot` edits. */
  slots: z.array(PrintDesignSlotSchema),
  /** Every slot the design draws at any size, parts expanded: what a design switch keeps edits for. Without `size` too. */
  offered: z.array(z.object({ id: z.string(), type: z.string() })),
  /** With `size`: the design's own block list for each region it draws there (03 3.7). */
  baseline: z.partialRecord(BlockRegionName, z.array(Block)),
  /** With `size`: the face each drawn region sits on as the template prints it; a block moves only within a face. */
  regionFaces: z.partialRecord(BlockRegionName, z.enum(['front', 'back', 'solo'])),
  /** With `size`: what each drawn region takes on that face: the block kinds its slot allows and how many blocks it holds (a `keep` block may pass the cap). Block ops refuse beyond both. */
  regionRules: z.partialRecord(
    BlockRegionName,
    z.object({ allow: z.array(BlockKindName), cap: z.number().int().min(1) }),
  ),
});
export type PrintDesignDetail = z.infer<typeof PrintDesignDetailSchema>;

export const PrintDesignPreviewSchema = z.strictObject({
  design: z.string().regex(ID_PATTERN).describe('A design id or alias.'),
  size: z.enum(PAPER_SIZES),
  faces: z.enum(['both', 'front']).optional().describe('Card sizes: `front` uses the solo frame.'),
  face: z
    .enum(['all', 'front', 'back'])
    .optional()
    .describe('The face to draw. Default all, which is front then back on a card.'),
  options: z
    .record(Id, Id)
    .refine((o) => Object.keys(o).length <= MAX_OPTIONS, 'Too many options.')
    .optional()
    .describe('Design options by id.'),
  palette: z
    .strictObject({
      bg: z.string().regex(HEX),
      fg: z.string().regex(HEX),
      accent: z.string().regex(HEX),
    })
    .optional()
    .describe('Pass colors. Default a dark blue.'),
  mono: z.boolean().optional().describe('One ink: the card printer K panel.'),
  edits: z
    .record(
      Id,
      z.strictObject({
        hide: z.literal(true).optional(),
        bind: Binding.optional(),
        label: z.string().trim().min(1).max(40).optional(),
      }),
    )
    .refine((e) => Object.keys(e).length <= MAX_CUSTOM_SLOTS, 'Too many slot edits.')
    .optional()
    .describe('Slot edits by slot id. The door code and its typed form take none.'),
  fields: z
    .record(
      z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/),
      z.union([z.string().max(MAX_BACK_TEXT), z.array(z.string().max(MAX_BACK_TEXT)).max(8)]),
    )
    .refine((f) => Object.keys(f).length <= MAX_CUSTOM_SLOTS * 2, 'Too many fields.')
    .optional()
    .describe('Values for the template fields the edits bind.'),
  back: z
    .array(
      z
        .string()
        .min(1)
        .max(MAX_BACK_TEXT + 50),
    )
    .max(MAX_BACK_BLOCKS)
    .optional()
    .describe('Back blocks, one string each.'),
});
export type PrintDesignPreview = z.infer<typeof PrintDesignPreviewSchema>;

/** The preview body, plus the org's block lists as the designer holds them (no save). */
export const PrintDesignFitSchema = PrintDesignPreviewSchema.extend({
  blocks: z
    .partialRecord(BlockRegionName, z.array(Block).max(MAX_BLOCKS_PER_REGION))
    .optional()
    .describe('Stored block lists by region. A region without one draws the design baseline.'),
});
export type PrintDesignFit = z.infer<typeof PrintDesignFitSchema>;

const FitEventSchema = z.object({
  slot: z.string().describe('The region slot.'),
  block: z.string().describe('The block id.'),
  event: z
    .string()
    .describe('shrunk, cut, moved, dropped, ellipsized, overflow, unmapped, demoted or omitted.'),
  face: z.string(),
  size: z.string(),
  pt: z.number().optional().describe('The final size of a shrunk block.'),
  rows: z.number().optional().describe('For cut: entries or lines still shown.'),
  to: z.string().optional().describe('For moved: the region slot the block went to.'),
  region: z
    .string()
    .optional()
    .describe(
      'For unmapped: the stored region no slot maps. For omitted: the region this size leaves out.',
    ),
});

export const PrintDesignFitResponseSchema = z.object({
  faces: z
    .array(z.object({ face: z.enum(['front', 'back', 'solo']), fit: z.array(FitEventSchema) }))
    .describe('What fitting did to each drawn face, on the sample text.'),
  issues: z
    .array(
      z.object({
        severity: z.enum(['error', 'warning', 'info']),
        code: z.string(),
        message: z.string(),
        path: z.string().optional(),
      }),
    )
    .describe('The block checks a save runs, without saving.'),
});
export type PrintDesignFitResponse = z.infer<typeof PrintDesignFitResponseSchema>;
