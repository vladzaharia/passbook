/** The print design spec (01 2.3): one strict JSON shape for designs, motifs and parts. */
import { z } from 'zod';
import { PAPER_KINDS } from '../template/paper-schema.ts';
import { PAPER_SIZES } from '../template/paper-sizes.ts';
import { Block, BlockRegionName } from './blocks/schema.ts';
import { PRINT_NEEDS } from './roles.ts';
import {
  Box,
  Colour,
  DesignId,
  FORMAT_SIZES,
  FORMATS,
  Format,
  Id,
  isCard,
  PaletteRef,
  type PrintFormat,
} from './schema-base.ts';
import { Slot } from './schema-slots.ts';

/** A part placed in a frame: its slot boxes are relative to `box`. */
export const PartUse = z.strictObject({ part: Id, box: Box, z: z.number().int().optional() });

export const Frame = z.strictObject({
  slots: z.array(Slot).optional(),
  parts: z.array(PartUse).optional(),
  /** Slot ids of the base design (`extends`) this frame leaves out. */
  drop: z.array(Id).optional(),
  /** Overrides the design's `punch` for this frame. */
  punch: z.boolean().optional(),
  /**
   * Regions without a `region` slot: an alias of another region (they share its space), `none` (03 3.2),
   * or `omit`: the region exists and keeps its blocks at every size, but this short strip draws none.
   */
  regions: z
    .partialRecord(
      BlockRegionName,
      z.union([BlockRegionName, z.literal('none'), z.literal('omit')]),
    )
    .optional(),
  /** Where an `omit` region's blocks draw at this size (a region with boxes of its own); unset: fit reports them `omitted`. Saved lists follow it too. */
  omitTo: z.partialRecord(BlockRegionName, BlockRegionName).optional(),
  /** The design's own block list per region, drawn until the org saves one (03 3.7). */
  baseline: z.partialRecord(BlockRegionName, z.array(Block).max(8)).optional(),
  /**
   * A baseline part this frame takes its blocks from; `drop` removes some by id. `baseline` then
   * overrides by block id and appends new ones. Resolved at gen time (`baseline-parts.ts`): the
   * runtime never sees this key.
   */
  baselineFrom: z
    .strictObject({
      part: Id,
      drop: z.array(Id).max(16).optional(),
      /** Set by `extends`: regions a child redrew, which take none of the part's blocks. */
      skip: z.array(BlockRegionName).optional(),
    })
    .optional(),
});
export type Frame = z.infer<typeof Frame>;

export const FACES = ['front', 'back', 'solo'] as const;
export type Face = (typeof FACES)[number];

export const FormatSpec = z.strictObject({
  front: Frame.optional(),
  /** Card only. */
  back: Frame.optional(),
  /** Card only: the front-only frame (`faces: front`). */
  solo: Frame.optional(),
  /** Paper only: a frame for one size of the format. */
  sizes: z.partialRecord(z.enum(PAPER_SIZES), Frame).optional(),
  /** Card only: on `faces: both` the door code is on the front unless this says `back`. */
  codeFace: z.enum(['front', 'back']).optional(),
});
export type FormatSpec = z.infer<typeof FormatSpec>;

const Formats = z.strictObject(
  Object.fromEntries(FORMATS.map((f) => [f, FormatSpec.optional()])) as Record<
    PrintFormat,
    z.ZodOptional<typeof FormatSpec>
  >,
);

const Option = z
  .strictObject({ id: Id, values: z.array(Id).min(1).max(12), default: Id })
  .refine((o) => o.values.includes(o.default), 'default not in values');

const BlueprintSlug = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);

export const PrintDesignSchema = z
  .strictObject({
    id: DesignId,
    /** Earlier ids: ids are permanent, a rename keeps the old one here. */
    aliases: z.array(DesignId).default([]),
    name: z.string().trim().min(1).max(40),
    extends: DesignId.optional(),
    fits: z.strictObject({
      kinds: z.array(z.enum(PAPER_KINDS)).min(1),
      blueprints: z.array(BlueprintSlug).default([]),
      /** Only the listed blueprints may use it. */
      only: z.boolean().default(false),
      needs: z.array(z.enum(PRINT_NEEDS)).default([]),
    }),
    /** Signatures only: the alternates the blueprint's picker shows next, in order. */
    offers: z.array(DesignId).optional(),
    defaultFor: z.array(z.strictObject({ kind: z.enum(PAPER_KINDS), format: Format })).default([]),
    rank: z.number().int().min(0).max(999).default(50),
    palette: z
      .strictObject({
        bg: PaletteRef,
        fg: PaletteRef,
        accent: PaletteRef,
        ink: PaletteRef,
        paper: PaletteRef,
      })
      .partial()
      .optional(),
    options: z.array(Option).max(8).optional(),
    /** `native`: drawn for one ink already; otherwise the engine derives mono (02 1.7). */
    mono: z.enum(['native', 'derived']).optional(),
    punch: z.boolean().optional(),
    formats: Formats,
  })
  .superRefine((d, ctx) => {
    for (const format of FORMATS) {
      const spec = d.formats[format];
      if (!spec) continue;
      const path = ['formats', format];
      if (isCard(format)) {
        if (spec.sizes) ctx.addIssue({ code: 'custom', path, message: 'sizes on a card format' });
      } else {
        if (spec.back || spec.solo)
          ctx.addIssue({ code: 'custom', path, message: 'back or solo on paper' });
        if (spec.codeFace) ctx.addIssue({ code: 'custom', path, message: 'codeFace on paper' });
        for (const size of Object.keys(spec.sizes ?? {}))
          if (!(FORMAT_SIZES[format] as readonly string[]).includes(size))
            ctx.addIssue({ code: 'custom', path, message: `${size} is not a ${format} size` });
      }
    }
  });
export type PrintDesignInput = z.input<typeof PrintDesignSchema>;
export type PrintDesign = z.output<typeof PrintDesignSchema>;

/** Path data in a 100 × 100 frame: commands and numbers only. */
const PathData = z
  .string()
  .min(1)
  .max(20_000)
  .regex(/^[MmLlHhVvCcSsQqTtAaZz0-9.,\se+-]+$/);

export const PrintMotifSchema = z.strictObject({
  id: Id,
  aliases: z.array(Id).default([]),
  paths: z
    .array(
      z.strictObject({
        /** Named paths can be highlighted (a section, a gate). */
        id: Id.optional(),
        d: PathData,
        role: Colour,
        fill: z.boolean().default(true),
        stroke: z.number().positive().max(10).optional(),
      }),
    )
    .min(1)
    .max(400),
});
export type PrintMotif = z.output<typeof PrintMotifSchema>;

export const PrintPartSchema = z.strictObject({
  id: Id,
  aliases: z.array(Id).default([]),
  slots: z.array(Slot).min(1),
});
export type PrintPart = z.output<typeof PrintPartSchema>;
