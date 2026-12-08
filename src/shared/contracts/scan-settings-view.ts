import { z } from 'zod';
import { IdSchema, type Json, JsonSchema, PlainLineSchema } from './common.ts';
import {
  EFFECTIVE_RULES,
  GroupKeySchema,
  LEVELS,
  LevelSchema,
  refineSettingsAt,
  ScreenKindSchema,
  ScreenPresetIdSchema,
  ScreenResolutionSchema,
  SettingsGateSchema,
  SheetLevelSchema,
  SourceSchema,
  settingsAtShape,
} from './scan-settings-base.ts';
import { settingsExplainShape } from './scan-settings-because.ts';
import { galleryHasAuto, galleryIds, ScreenGallerySchema } from './scan-settings-presets.ts';

export * from './scan-settings-base.ts';
export * from './scan-settings-because.ts';
export * from './scan-settings-presets.ts';
export * from './scan-settings-preview.ts';
export * from './scan-settings-read.ts';
export * from './scan-settings-spec.ts';

/**
 * The settings view: what the Console reads for one sheet (unified settings §2.2). Write routes
 * and audit actions stay per layer. Hidden means absent: the server omits platform-off groups,
 * Buddy on white-label and scenes while Buddy resolves off; only "Not on this device" is sent.
 */

/** Any JSON value, never missing: null is the only "unset". */
export const PresentJsonSchema = JsonSchema.refine((value) => value !== undefined, {
  message: 'Send null for an unset value.',
}) as z.ZodType<Json>;

/** A server-merged value in words: "Effective: QR, LiveCode · Org ∩ Session". The Console never merges. */
export const EffectiveLineSchema = z.strictObject({
  label: PlainLineSchema(40),
  value: PlainLineSchema(120),
  sources: z.array(SourceSchema).min(1).max(5),
  rule: z.enum(EFFECTIVE_RULES),
});
export type EffectiveLine = z.infer<typeof EffectiveLineSchema>;

/**
 * One row inside a group whose rows come from different places (Words: in, out, value, hold,
 * desk). A Template row is read-only and names its template.
 */
export const SettingsFieldViewSchema = z
  .strictObject({
    key: GroupKeySchema,
    source: SourceSchema,
    value: PresentJsonSchema,
    template: z.strictObject({ name: PlainLineSchema(60) }).optional(),
    ...settingsExplainShape,
  })
  .refine((field) => (field.source === 'template') === (field.template !== undefined), {
    message: 'A Template row names its template; no other row does.',
    path: ['template'],
  });
export type SettingsFieldView = z.infer<typeof SettingsFieldViewSchema>;

export const SettingsGroupViewSchema = z.strictObject({
  key: GroupKeySchema,
  /** The level the value comes from; equal to the sheet's level when this level overrides. */
  source: SourceSchema,
  value: PresentJsonSchema,
  /** What Reset would fall back to, and its source. */
  parentValue: PresentJsonSchema,
  parentSource: SourceSchema,
  levels: z.array(LevelSchema).min(1).max(LEVELS.length),
  gate: SettingsGateSchema.optional(),
  /** Listed in the footer as "Not on this device". Anything else unavailable is not sent. */
  hidden: z.literal('capability').optional(),
  effective: z.array(EffectiveLineSchema).max(8).optional(),
  /** The server fell back for this group (`kiosk.resolve_fallback`); `from` is the level it used. */
  warning: z.strictObject({ code: z.literal('resolve_fallback'), from: SourceSchema }).optional(),
  /** Per-row sources, when rows differ; `value` stays the whole group's value. */
  fields: z.array(SettingsFieldViewSchema).max(16).optional(),
  /** `value` may read `'auto'` where the field derives; `because` says why, `heldBy` who holds it. */
  ...settingsExplainShape,
});
export type SettingsGroupView = z.infer<typeof SettingsGroupViewSchema>;

/** The preset of one gallery at this level. */
export const SettingsPresetViewSchema = z.strictObject({
  gallery: ScreenGallerySchema,
  id: ScreenPresetIdSchema,
  source: SourceSchema,
  /** Diffed against the preset on read, never stored. A stamped Lobby preset keeps its id. */
  edited: z.boolean(),
  /** For `auto` in an arrangement or the guest look: what it resolved to, and the reported screen. */
  auto: ScreenResolutionSchema.extend({ resolved: ScreenPresetIdSchema }).optional(),
});
export type SettingsPresetView = z.infer<typeof SettingsPresetViewSchema>;

/**
 * `GET /screen-settings`. `level` names the sheet: org takes no ids, session its session, setup
 * the scanner row (`deviceId` only; never a kiosk), device the scanner inside its session.
 */
export const ScreenSettingsQuerySchema = z
  .strictObject({ orgId: IdSchema.optional(), kind: ScreenKindSchema, ...settingsAtShape })
  .superRefine(refineSettingsAt);
export type ScreenSettingsQuery = z.infer<typeof ScreenSettingsQuerySchema>;

export const SettingsViewSchema = z
  .strictObject({
    kind: ScreenKindSchema,
    level: SheetLevelSchema,
    /** The level's write revision; a stale save is refused with 409. */
    revision: z.number().int().nonnegative(),
    /** One per gallery the level sets; empty where it sets none (org, or a kind's session). */
    presets: z.array(SettingsPresetViewSchema).max(3),
    groups: z.array(SettingsGroupViewSchema).max(40),
  })
  .superRefine((view, ctx) => {
    if (view.kind === 'kiosk' && view.level === 'setup')
      ctx.addIssue({
        code: 'custom',
        path: ['level'],
        message: 'A kiosk is set at its device level.',
      });
    const galleries = new Set<string>();
    view.presets.forEach((preset, i) => {
      const ids = galleryIds(view.kind, preset.gallery);
      if (!ids?.includes(preset.id))
        ctx.addIssue({
          code: 'custom',
          path: ['presets', i, 'id'],
          message: 'Not a preset of this screen.',
        });
      if (galleries.has(preset.gallery))
        ctx.addIssue({
          code: 'custom',
          path: ['presets', i, 'gallery'],
          message: 'One preset per gallery.',
        });
      galleries.add(preset.gallery);
      const auto = preset.id === 'auto' && galleryHasAuto(view.kind, preset.gallery);
      if (preset.auto && !auto)
        ctx.addIssue({
          code: 'custom',
          path: ['presets', i, 'auto'],
          message: 'Only Automatic resolves.',
        });
    });
    const keys = view.groups.map((group) => group.key);
    if (new Set(keys).size !== keys.length)
      ctx.addIssue({ code: 'custom', path: ['groups'], message: 'One entry per group.' });
  });
export type SettingsView = z.infer<typeof SettingsViewSchema>;
