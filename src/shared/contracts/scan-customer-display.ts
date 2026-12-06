import { z } from 'zod';
import {
  type VerdictWordSlot,
  verdictLineIssue,
  verdictSetIssue,
  verdictWordIssue,
} from '../verdict-words.ts';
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

/** A verdict word as stored or received: plain text, no lint. The lint runs on write only. */
const StoredWordSchema = PlainLineSchema(20);
/** The legacy session `refusedLine`: linted as the desk word, on write. */
export const DeskLineSchema = PlainLineSchema(40).refine(
  (line) => verdictLineIssue(line, 'desk', 40) === null,
  'Name no reason and no refusal.',
);
/** The verdict slots a customer sees, guarded by the word lint (`verdict-words.ts`). */
export const VerdictWordSchema = StoredWordSchema.superRefine((word, ctx) => {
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
/** What sits under the word. `text` is the org's own line, linted per slot. */
const SubSettingSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.enum(['none', 'until', 'greet', 'lane', 'stayed']) }),
  z.strictObject({ kind: z.literal('text'), text: PlainLineSchema(32) }),
]);
/** A word, an icon and a sub line. Desk and hold carry no sub (05 §4.1), so they use `deskSlot`. */
const slot = <G extends z.ZodType>(glyph: G, word: z.ZodType<string>) =>
  z.strictObject({
    word: word.optional(),
    icon: z.union([glyph, MaskSchema]).optional(),
    sub: SubSettingSchema.optional(),
  });
const deskSlot = <G extends z.ZodType>(glyph: G, word: z.ZodType<string>) =>
  z.strictObject({ word: word.optional(), icon: z.union([glyph, MaskSchema]).optional() });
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
const slotsOf = (word: z.ZodType<string>) =>
  z
    .strictObject({
      in: slot(VerdictGlyphGoSchema, word),
      out: slot(VerdictGlyphGoSchema, word),
      value: slot(VerdictGlyphGoSchema, word),
      hold: deskSlot(VerdictGlyphDeskSchema, word),
      desk: deskSlot(VerdictGlyphDeskSchema, word),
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
/** The org's own sub line is a verdict word too: same rules, wider cap. */
function lintSubLines(
  slots:
    | { [name in 'in' | 'out' | 'value']?: { sub?: { kind: string; text?: string } } }
    | undefined,
  ctx: z.RefinementCtx,
  path: (string | number)[],
) {
  for (const name of ['in', 'out', 'value'] as const) {
    const sub = slots?.[name]?.sub;
    if (sub?.kind !== 'text' || sub.text === undefined) continue;
    const issue = verdictLineIssue(sub.text, name);
    if (issue)
      ctx.addIssue({ code: 'custom', path: [...path, name, 'sub', 'text'], message: issue });
  }
}

/** A write is strict and linted; a read drops unknown keys and keeps stored words as they are. */
const object = <T extends z.ZodRawShape>(write: boolean, shape: T) =>
  (write ? z.strictObject(shape) : z.object(shape)) as z.ZodObject<T, z.core.$strict>;

function verdictSettings(write: boolean) {
  const word = write ? VerdictWordSchema : StoredWordSchema;
  const base = object(write, {
    style: z.enum(VERDICT_STYLES),
    layout: z.enum(VERDICT_LAYOUTS),
    arrows: z.enum(VERDICT_ARROWS),
    fill: z.enum(['wash', 'sheet']),
    glyphSize: z.enum(['normal', 'hero']),
    caps: z.boolean(),
    /** Split lanes (V4): which side is Go and which is the desk, and the idle lane words (at most 12). */
    split: object(write, {
      go: SideSchema,
      desk: SideSchema,
      words: z.tuple([PlainLineSchema(12), PlainLineSchema(12)]),
    }),
    slots: slotsOf(word),
    /** First match wins, at most 8. Resolved server-side; the screen gets only `route` and `lane`. */
    routes: z.array(RouteRuleSchema).max(8),
    /** One fixed route for desk and hold: a route that varied by refusal would be a reason. */
    deskRoute: RouteSchema.nullable(),
    holdRoute: RouteSchema.nullable(),
  }).partial();
  if (!write) return base;
  return base.superRefine((verdict, ctx) => {
    const words: Partial<Record<VerdictWordSlot, string | undefined>> = {};
    for (const name of ['in', 'out', 'value', 'hold', 'desk'] as const) {
      words[name] = verdict.slots?.[name]?.word;
    }
    lintVerdictWords(words, ctx, ['slots']);
    lintSubLines(verdict.slots, ctx, ['slots']);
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
    for (const [index, rule] of (verdict.routes ?? []).entries()) {
      const issue = rule.lane === undefined ? null : verdictWordIssue(rule.lane);
      if (issue) ctx.addIssue({ code: 'custom', path: ['routes', index, 'lane'], message: issue });
    }
  });
}
export const VerdictSettingsSchema = verdictSettings(true);
/** What a stored row or a client reads: the same fields, unlinted, so a later-banned word is kept. */
export const VerdictSettingsReadSchema = verdictSettings(false);
export type VerdictSettings = z.infer<typeof VerdictSettingsSchema>;

/** The template doc's own words: in, out and value only, never desk or hold (`scan-display/schema.ts`). */
export const TemplateVerdictSchema = z
  .strictObject({
    in: slot(VerdictGlyphGoSchema, VerdictWordSchema),
    out: slot(VerdictGlyphGoSchema, VerdictWordSchema),
    value: slot(VerdictGlyphGoSchema, VerdictWordSchema),
  })
  .partial()
  .superRefine((verdict, ctx) => {
    lintVerdictWords(
      { in: verdict.in?.word, out: verdict.out?.word, value: verdict.value?.word },
      ctx,
    );
    lintSubLines(verdict, ctx, []);
  });

const sessionWords = (word: z.ZodType<string>) =>
  z.strictObject({ in: word, out: word, value: word, hold: word, desk: word }).partial();
/** The session's own voice across its screens: one word per slot. `refusedLine` aliases `desk`. */
export const SessionVerdictWordsSchema = sessionWords(VerdictWordSchema).superRefine((words, ctx) =>
  lintVerdictWords(words, ctx),
);
export const SessionVerdictSchema = z.strictObject({ words: SessionVerdictWordsSchema.optional() });
/** A stored session word is kept on read; a screen falls back through `usableVerdictWord`. */
export const SessionVerdictReadSchema = z.strictObject({
  words: sessionWords(StoredWordSchema).optional(),
});

/** What a customer screen says. Each field is optional; the defaults are in `copy/scan-customer.ts`. */
export const SessionCustomerSettingsSchema = z.strictObject({
  welcome: PlainLineSchema(40).optional(),
  refusedLine: DeskLineSchema.optional(),
  verdict: SessionVerdictSchema.optional(),
  greet: z.boolean().optional(),
  showReady: z.boolean().optional(),
  showDraft: z.boolean().optional(),
});
export type SessionCustomerSettings = z.infer<typeof SessionCustomerSettingsSchema>;
/** A stored session read: a verdict word that a later lint bans still parses. */
export const SessionCustomerSettingsReadSchema = SessionCustomerSettingsSchema.extend({
  verdict: SessionVerdictReadSchema.optional(),
});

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
    verdict: VerdictSettingsReadSchema.optional().catch(undefined),
  })
  .meta({
    // The OpenAPI generator cannot describe `.catch`; the write schema documents each field.
    type: 'object',
    description:
      'Same fields as the write body (`CustomerDisplaySettings`). An unreadable field is absent.',
  });

/**
 * Settings for a customer or monitor screen: its routing rules stay on the server, the screen is
 * sent the resolved `route` and `lane` only.
 */
export function omitRoutingSettings<T extends { display?: { customer?: { verdict?: object } } }>(
  settings: T,
): T {
  const customer = settings.display?.customer;
  if (!customer?.verdict || !('routes' in customer.verdict)) return settings;
  const { routes: _routes, ...verdict } = customer.verdict as { routes?: unknown };
  return { ...settings, display: { ...settings.display, customer: { ...customer, verdict } } };
}
