import { z } from 'zod';
import {
  VERDICT_LINE_MAX_CHARS,
  VERDICT_WORD_MAX_CHARS,
  type VerdictWordSlot,
  verdictLineIssue,
  verdictWordIssue,
} from '../verdict-words.ts';
import { IdSchema, PlainLineSchema } from './common.ts';
import {
  LaneSchema,
  RouteSchema,
  VerdictGlyphDeskSchema,
  VerdictGlyphGoSchema,
} from './scan-customer.ts';
import { lintSubLines, lintVerdictWords } from './scan-customer-display-lint.ts';
import { asRecord, isRetiredV4, migrateRetiredV4 } from './scan-customer-display-migrate.ts';
import { ScreenShaSchema } from './scan-screen.ts';
import { ScreenScenesSchema } from './scan-settings-spec.ts';
import { BrightnessSettingsReadSchema, BrightnessSettingsSchema } from './screen-brightness.ts';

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

/** A write is strict and linted; a read drops unknown keys and keeps stored words as they are. */
const object = <T extends z.ZodRawShape>(write: boolean, shape: T) =>
  (write ? z.strictObject(shape) : z.object(shape)) as z.ZodObject<T, z.core.$strict>;

const ModuleBase = {
  on: z.boolean(),
  position: z.enum(['auto', 'start', 'end']),
};
/** At most one of each kind; array order is the order on screen. */
const screenModule = (write: boolean) =>
  z.discriminatedUnion('kind', [
    object(write, { kind: z.literal('accepted'), ...ModuleBase, show: z.enum(['art', 'tiles']) }),
    object(write, { kind: z.literal('howto'), ...ModuleBase, motion: z.enum(['full', 'simple']) }),
    object(write, { kind: z.literal('hours'), ...ModuleBase }),
    object(write, { kind: z.literal('event'), ...ModuleBase }),
    /** The link is built server-side from the org's join page; never a capability URL. */
    object(write, { kind: z.literal('getPass'), ...ModuleBase }),
    object(write, { kind: z.literal('message'), ...ModuleBase, text: PlainLineSchema(80) }),
    /** The key shows on a public screen on purpose; it is never logged. */
    object(write, {
      kind: z.literal('wifi'),
      ...ModuleBase,
      network: PlainLineSchema(32),
      key: z.string().max(63),
      qr: z.boolean(),
    }),
    object(write, { kind: z.literal('help'), ...ModuleBase }),
  ]);
export const ScreenModuleSchema = screenModule(true);
/** A client reads a module it understands and skips one it does not (a newer kind, a bad field). */
export const ScreenModuleReadSchema = z.preprocess(
  (value) => (screenModule(false).safeParse(value).success ? value : null),
  screenModule(false).nullable(),
);
export type ScreenModule = z.infer<typeof ScreenModuleSchema>;
export const MAX_SCREEN_MODULES = 8;
const uniqueKinds = (modules: { kind: string }[]) =>
  new Set(modules.map((module) => module.kind)).size === modules.length;

const dwellOf = (write: boolean) =>
  object(write, {
    okMs: z.number().int().min(1000).max(15000),
    seeDeskMs: z.number().int().min(2000).max(20000),
  }).partial();
const DwellSchema = dwellOf(true);

/** A verdict word as stored or received: plain text, no lint. The lint runs on write only. */
const StoredWordSchema = PlainLineSchema(VERDICT_WORD_MAX_CHARS);
/** The legacy session `refusedLine`: linted as the desk word, on write. */
export const DeskLineSchema = PlainLineSchema(VERDICT_LINE_MAX_CHARS).refine(
  (line) => verdictLineIssue(line, 'desk', VERDICT_LINE_MAX_CHARS) === null,
  'Name no reason and no refusal.',
);
/** The verdict slots a customer sees, guarded by the word lint (`verdict-words.ts`). */
export const VerdictWordSchema = StoredWordSchema.superRefine((word, ctx) => {
  const issue = verdictWordIssue(word);
  if (issue) ctx.addIssue({ code: 'custom', message: issue });
});
export const ROUTE_STYLES = ['arrow', 'rail'] as const;
/** V4 Split lanes is retired: a write refuses it and a read turns it into V3 with its route. */
export const VERDICT_STYLES = ['v1', 'v2', 'v3', 'v5', 'v6', 'v7', 'v8', 'v9'] as const;
export const VERDICT_LAYOUTS = ['stack', 'arrow-hero', 'arrow-edge', 'inline', 'text'] as const;
export const VERDICT_ARROWS = [
  'shaft',
  'chevron',
  'chevrons',
  'turn',
  'circle',
  'block',
  'none',
] as const;
/** An org mask, by sha; served by the screen art route. */
const maskOf = (write: boolean) => object(write, { mark: ScreenShaSchema });
/** What sits under the word. `text` is the org's own line, linted per slot. */
const subSettingOf = (write: boolean) =>
  z.discriminatedUnion('kind', [
    object(write, { kind: z.enum(['none', 'until', 'greet', 'lane', 'stayed']) }),
    object(write, { kind: z.literal('text'), text: PlainLineSchema(32) }),
  ]);
/** A word, an icon and a sub line. Desk and hold carry no sub (05 §4.1), so they use `deskSlot`. */
const slot = <G extends z.ZodType>(write: boolean, glyph: G, word: z.ZodType<string>) =>
  object(write, {
    word: word.optional(),
    icon: z.union([glyph, maskOf(write)]).optional(),
    sub: subSettingOf(write).optional(),
  });
const deskSlot = <G extends z.ZodType>(write: boolean, glyph: G, word: z.ZodType<string>) =>
  object(write, { word: word.optional(), icon: z.union([glyph, maskOf(write)]).optional() });
/** Which page of a template a rule may name: its pass, a scan-display variant, or a zone. Never a person. */
const routeRuleOf = (write: boolean) =>
  object(write, {
    when: object(write, {
      templates: z.array(IdSchema).max(8).optional(),
      variants: z
        .array(object(write, { template: IdSchema, variant: IdSchema }))
        .max(8)
        .optional(),
      zones: z.array(IdSchema).max(8).optional(),
    }),
    route: RouteSchema,
    lane: LaneSchema.optional(),
  });
const slotsOf = (write: boolean, word: z.ZodType<string>) =>
  object(write, {
    in: slot(write, VerdictGlyphGoSchema, word),
    out: slot(write, VerdictGlyphGoSchema, word),
    value: slot(write, VerdictGlyphGoSchema, word),
    hold: deskSlot(write, VerdictGlyphDeskSchema, word),
    desk: deskSlot(write, VerdictGlyphDeskSchema, word),
  }).partial();
function verdictSettings(write: boolean) {
  const word = write ? VerdictWordSchema : StoredWordSchema;
  const base = object(write, {
    style: z.enum(VERDICT_STYLES),
    layout: z.enum(VERDICT_LAYOUTS),
    arrows: z.enum(VERDICT_ARROWS),
    fill: z.enum(['wash', 'sheet']),
    glyphSize: z.enum(['normal', 'hero']),
    caps: z.boolean(),
    /** This screen's lane, in the guest's frame: the arrow V3 shows on a go and the lane name under it. */
    route: object(write, { arrow: RouteSchema, lane: LaneSchema.optional() }),
    /** How a route shows: `arrow` is one arrow in the glyph seat; `rail` lights the route's edge and keeps one message. Absent means the arrow; it stays absent so a partial write keeps a stored rail. `route` and `routeStyle` apply to the whole screen, ahead of the per-page `routes` rules. */
    routeStyle: z.enum(ROUTE_STYLES),
    slots: slotsOf(write, word),
    /** First match wins, at most 8. Resolved server-side; the screen gets only `route` and `lane`. */
    routes: z.array(routeRuleOf(write)).max(8),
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
    const screenLane = verdict.route?.lane;
    const laneIssue = screenLane === undefined ? null : verdictWordIssue(screenLane);
    if (laneIssue) ctx.addIssue({ code: 'custom', path: ['route', 'lane'], message: laneIssue });
    for (const [index, rule] of (verdict.routes ?? []).entries()) {
      const issue = rule.lane === undefined ? null : verdictWordIssue(rule.lane);
      if (issue) ctx.addIssue({ code: 'custom', path: ['routes', index, 'lane'], message: issue });
    }
  });
}
export const RETIRED_V4_MESSAGE = "Verdict style v4 is retired; use v3 with routeStyle 'rail'.";
/** A write names V4 in its style, layout or split key: one fixed issue, not an enum miss. */
export const VerdictSettingsSchema = z.preprocess((value, ctx) => {
  const stored = asRecord(value);
  if (stored && (isRetiredV4(stored) || 'split' in stored)) {
    const key = stored.style === 'v4' ? 'style' : stored.layout === 'split' ? 'layout' : 'split';
    ctx.issues.push({ code: 'custom', input: value, path: [key], message: RETIRED_V4_MESSAGE });
    return z.NEVER;
  }
  return value;
}, verdictSettings(true));

/** What a stored row or a client reads: the same fields, unlinted, so a later-banned word is kept. */
export const VerdictSettingsReadSchema = z.preprocess(migrateRetiredV4, verdictSettings(false));
export type VerdictSettings = z.infer<typeof VerdictSettingsSchema>;

/** The template doc's own words: in, out and value only, never desk or hold (`scan-display/schema.ts`). */
export const TemplateVerdictSchema = z
  .strictObject({
    in: slot(true, VerdictGlyphGoSchema, VerdictWordSchema),
    out: slot(true, VerdictGlyphGoSchema, VerdictWordSchema),
    value: slot(true, VerdictGlyphGoSchema, VerdictWordSchema),
  })
  .partial()
  .superRefine((verdict, ctx) => {
    lintVerdictWords(
      { in: verdict.in?.word, out: verdict.out?.word, value: verdict.value?.word },
      ctx,
    );
    lintSubLines(verdict, ctx, []);
  });

const sessionWords = (write: boolean, word: z.ZodType<string>) =>
  object(write, { in: word, out: word, value: word, hold: word, desk: word }).partial();
/** The session's own voice across its screens: one word per slot. `refusedLine` aliases `desk`. */
export const SessionVerdictWordsSchema = sessionWords(true, VerdictWordSchema).superRefine(
  (words, ctx) => lintVerdictWords(words, ctx),
);
export const SessionVerdictSchema = z.strictObject({ words: SessionVerdictWordsSchema.optional() });
/** A stored session word is kept on read; a screen falls back through `usableVerdictWord`. */
export const SessionVerdictReadSchema = z.object({
  words: sessionWords(false, StoredWordSchema).optional(),
});

/** What a customer screen says. Each field is optional; the defaults are in `copy/scan-customer.ts`. */
export const SessionCustomerSettingsSchema = z.strictObject({
  welcome: PlainLineSchema(VERDICT_LINE_MAX_CHARS).optional(),
  refusedLine: DeskLineSchema.optional(),
  verdict: SessionVerdictSchema.optional(),
  greet: z.boolean().optional(),
  showReady: z.boolean().optional(),
  showDraft: z.boolean().optional(),
});
export type SessionCustomerSettings = z.infer<typeof SessionCustomerSettingsSchema>;
/** A stored session read: a verdict word that a later lint bans still parses. */
export const SessionCustomerSettingsReadSchema = z
  .object(SessionCustomerSettingsSchema.shape)
  .extend({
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
    posters: PostersSchema.refine(
      (value): boolean => value === undefined,
      'Posters are not available yet.',
    ),
    verdict: VerdictSettingsSchema,
    /** Backlight levels and sleep hours (G15). Console only; the shell never reads it. */
    brightness: BrightnessSettingsSchema,
    /** Buddy on the screen; absent follows the look (off on Queue and Compact). */
    buddy: z.boolean(),
    /** Buddy's opt-in scenes; `SCREEN_SCENES_ENABLED` = "0" turns them off for every screen. */
    scenes: ScreenScenesSchema,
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
    dwell: dwellOf(false).optional().catch(undefined),
    modules: z
      .array(ScreenModuleReadSchema)
      .max(MAX_SCREEN_MODULES)
      .transform((list) => list.filter((module) => module !== null))
      .optional()
      .catch(undefined),
    posters: PostersSchema.optional().catch(undefined),
    verdict: VerdictSettingsReadSchema.optional().catch(undefined),
    brightness: BrightnessSettingsReadSchema.optional().catch(undefined),
    buddy: z.boolean().optional().catch(undefined),
    scenes: ScreenScenesSchema.optional().catch(undefined),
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
