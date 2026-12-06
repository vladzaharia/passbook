import { z } from 'zod';
import { type VerdictWordSlot, verdictSetIssue, verdictWordIssue } from '../verdict-words.ts';
import { IdSchema, PlainLineSchema } from './common.ts';
import {
  LaneSchema,
  RouteSchema,
  VerdictGlyphDeskSchema,
  VerdictGlyphGoSchema,
} from './scan-customer.ts';
import { ScreenShaSchema } from './scan-screen.ts';

/**
 * What a customer or monitor screen is set up to show (Marquee G7, G8, G14; verdict styles 05 §5).
 * Stored at `scanners.settings.display.customer`; a session device override carries the same key.
 * An absent field means the preset's default (`customerDisplayDefaults`). No screen-side control
 * writes it. The write schema is strict and linted; clients read with the `Read` variant, which
 * drops what it cannot parse.
 */

export const MARQUEE_PRESETS = [
  'auto',
  'validator',
  'split',
  'greeting',
  'receipt',
  'frame',
  'line',
  'strip',
  'desk',
] as const;
export const MarqueePresetSchema = z.enum(MARQUEE_PRESETS);
/** Which edge the reader sits on, so the idle cue points at it. Shared with Lobby. */
export const ReaderEdgeSchema = z.enum(['auto', 'top', 'bottom', 'left', 'right', 'none']);

const ModuleBase = {
  on: z.boolean(),
  position: z.enum(['auto', 'start', 'end']),
};
/** At most one of each kind; array order is the order on screen. */
export const ScreenModuleSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('accepted'), ...ModuleBase, show: z.enum(['art', 'tiles']) }),
  z.strictObject({ kind: z.literal('howto'), ...ModuleBase, motion: z.enum(['full', 'simple']) }),
  z.strictObject({ kind: z.literal('hours'), ...ModuleBase }),
  z.strictObject({ kind: z.literal('event'), ...ModuleBase }),
  /** The link is built server-side from the org's join page; never a capability URL. */
  z.strictObject({ kind: z.literal('getPass'), ...ModuleBase }),
  z.strictObject({ kind: z.literal('message'), ...ModuleBase, text: PlainLineSchema(80) }),
  /** The key shows on a public screen on purpose; it is never logged. */
  z.strictObject({
    kind: z.literal('wifi'),
    ...ModuleBase,
    network: PlainLineSchema(32),
    key: z.string().max(63),
    qr: z.boolean(),
  }),
  z.strictObject({ kind: z.literal('help'), ...ModuleBase }),
]);
export type ScreenModule = z.infer<typeof ScreenModuleSchema>;
export const MAX_SCREEN_MODULES = 8;
const uniqueKinds = (modules: { kind: string }[]) =>
  new Set(modules.map((module) => module.kind)).size === modules.length;

const DwellSchema = z
  .strictObject({
    okMs: z.number().int().min(1000).max(15000),
    seeDeskMs: z.number().int().min(2000).max(20000),
  })
  .partial();

/** The verdict slots a customer sees, guarded by the word lint (`verdict-words.ts`). */
export const VerdictWordSchema = PlainLineSchema(20).superRefine((word, ctx) => {
  const issue = verdictWordIssue(word);
  if (issue) ctx.addIssue({ code: 'custom', message: issue });
});
export const VERDICT_STYLES = ['v1', 'v2', 'v3', 'v4', 'v5', 'v6', 'v7', 'v8', 'v9'] as const;
export const VERDICT_LAYOUTS = [
  'stack',
  'arrow-hero',
  'arrow-edge',
  'inline',
  'split',
  'text',
] as const;
export const VERDICT_ARROWS = [
  'shaft',
  'chevron',
  'chevrons',
  'turn',
  'circle',
  'block',
  'none',
] as const;
const SideSchema = z.enum(['left', 'right', 'top', 'bottom']);
/** An org mask, by sha; served by the screen art route. */
const MaskSchema = z.strictObject({ mark: ScreenShaSchema });
/** What sits under the word. `text` is the org's own line. */
const SubSettingSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.enum(['none', 'until', 'greet', 'lane', 'stayed']) }),
  z.strictObject({ kind: z.literal('text'), text: PlainLineSchema(32) }),
]);
const slot = <G extends z.ZodType>(glyph: G) =>
  z.strictObject({
    word: VerdictWordSchema.optional(),
    icon: z.union([glyph, MaskSchema]).optional(),
    sub: SubSettingSchema.optional(),
  });
/** Which page of a template a rule may name: its pass, a scan-display variant, or a zone. Never a person. */
const RouteRuleSchema = z.strictObject({
  when: z.strictObject({
    templates: z.array(IdSchema).max(8).optional(),
    variants: z
      .array(z.strictObject({ template: IdSchema, variant: IdSchema }))
      .max(8)
      .optional(),
    zones: z.array(IdSchema).max(8).optional(),
  }),
  route: RouteSchema,
  lane: LaneSchema.optional(),
});
const SlotsSchema = z
  .strictObject({
    in: slot(VerdictGlyphGoSchema),
    out: slot(VerdictGlyphGoSchema),
    value: slot(VerdictGlyphGoSchema),
    hold: slot(VerdictGlyphDeskSchema),
    desk: slot(VerdictGlyphDeskSchema),
  })
  .partial();
/** Lint the words of a slot record; the issue lands on the field that broke it. */
function lintVerdictWords(
  words: Partial<Record<VerdictWordSlot, string | undefined>>,
  ctx: z.RefinementCtx,
  path: (string | number)[] = [],
) {
  const present: Partial<Record<VerdictWordSlot, string>> = {};
  for (const [name, word] of Object.entries(words) as [VerdictWordSlot, string | undefined][]) {
    if (word === undefined) continue;
    present[name] = word;
    const issue = verdictWordIssue(word, name);
    if (issue) ctx.addIssue({ code: 'custom', path: [...path, name], message: issue });
  }
  const across = verdictSetIssue(present);
  if (across) ctx.addIssue({ code: 'custom', path, message: across });
}

export const VerdictSettingsSchema = z
  .strictObject({
    style: z.enum(VERDICT_STYLES),
    layout: z.enum(VERDICT_LAYOUTS),
    arrows: z.enum(VERDICT_ARROWS),
    fill: z.enum(['wash', 'sheet']),
    glyphSize: z.enum(['normal', 'hero']),
    caps: z.boolean(),
    /** Split lanes (V4): which side is Go and which is the desk, and the idle lane words (at most 12). */
    split: z.strictObject({
      go: SideSchema,
      desk: SideSchema,
      words: z.tuple([PlainLineSchema(12), PlainLineSchema(12)]),
    }),
    slots: SlotsSchema,
    /** First match wins, at most 8. Resolved server-side; the screen gets only `route` and `lane`. */
    routes: z.array(RouteRuleSchema).max(8),
    /** One fixed route for desk and hold: a route that varied by refusal would be a reason. */
    deskRoute: RouteSchema.nullable(),
    holdRoute: RouteSchema.nullable(),
  })
  .partial()
  .superRefine((verdict, ctx) => {
    const words: Partial<Record<VerdictWordSlot, string | undefined>> = {};
    for (const name of ['in', 'out', 'value', 'hold', 'desk'] as const) {
      words[name] = verdict.slots?.[name]?.word;
    }
    lintVerdictWords(words, ctx, ['slots']);
    const { split } = verdict;
    if (split?.go && split.go === split.desk) {
      ctx.addIssue({
        code: 'custom',
        path: ['split'],
        message: 'Go and desk need different sides.',
      });
    }
    for (const [index, lane] of (split?.words ?? []).entries()) {
      const issue = verdictWordIssue(lane);
      if (issue) ctx.addIssue({ code: 'custom', path: ['split', 'words', index], message: issue });
    }
  });
export type VerdictSettings = z.infer<typeof VerdictSettingsSchema>;

/** The template doc's own words: in, out and value only, never desk or hold (`scan-display/schema.ts`). */
export const TemplateVerdictSchema = z
  .strictObject({
    in: slot(VerdictGlyphGoSchema),
    out: slot(VerdictGlyphGoSchema),
    value: slot(VerdictGlyphGoSchema),
  })
  .partial()
  .superRefine((verdict, ctx) =>
    lintVerdictWords(
      { in: verdict.in?.word, out: verdict.out?.word, value: verdict.value?.word },
      ctx,
    ),
  );

/** The session's own voice across its screens: one word per slot. `refusedLine` aliases `desk`. */
export const SessionVerdictWordsSchema = z
  .strictObject({
    in: VerdictWordSchema,
    out: VerdictWordSchema,
    value: VerdictWordSchema,
    hold: VerdictWordSchema,
    desk: VerdictWordSchema,
  })
  .partial()
  .superRefine((words, ctx) => lintVerdictWords(words, ctx));
export const SessionVerdictSchema = z.strictObject({ words: SessionVerdictWordsSchema.optional() });

const PostersSchema = z.array(ScreenShaSchema).max(5).nullable();

/** A write. `posters` is reserved for the org's uploaded posters (G6): setting it is refused for now. */
export const CustomerDisplaySettingsSchema = z
  .strictObject({
    preset: MarqueePresetSchema,
    readerEdge: ReaderEdgeSchema,
    dwell: DwellSchema,
    modules: z
      .array(ScreenModuleSchema)
      .max(MAX_SCREEN_MODULES)
      .refine(uniqueKinds, 'Use each module once.'),
    posters: PostersSchema.refine((value) => value === undefined, 'Posters are not available yet.'),
    verdict: VerdictSettingsSchema,
  })
  .partial();
export type CustomerDisplaySettings = z.infer<typeof CustomerDisplaySettingsSchema>;

/**
 * What a client or a stored row reads: an unreadable field reads as absent (the preset's default)
 * and unknown keys are dropped, so a newer server never blanks an older screen.
 */
export const CustomerDisplaySettingsReadSchema = z
  .object({
    preset: MarqueePresetSchema.optional().catch(undefined),
    readerEdge: ReaderEdgeSchema.optional().catch(undefined),
    dwell: DwellSchema.optional().catch(undefined),
    modules: z.array(ScreenModuleSchema).max(MAX_SCREEN_MODULES).optional().catch(undefined),
    verdict: VerdictSettingsSchema.optional().catch(undefined),
  })
  .meta({
    // The OpenAPI generator cannot describe `.catch`; the write schema documents each field.
    type: 'object',
    description:
      'Same fields as the write body (`CustomerDisplaySettings`). An unreadable field is absent.',
  });
