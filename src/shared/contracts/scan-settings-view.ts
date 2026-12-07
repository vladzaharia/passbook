import { z } from 'zod';
import { PLAN_IDS } from '../catalog/types.ts';
import { IdSchema, JsonSchema, PlainLineSchema } from './common.ts';
import type { EntitlementKey } from './entitlements.ts';
import { ScanOutcomeSchema } from './scan.ts';
import { ScanAdminScopeSchema } from './scan-base.ts';
import { ScanCustomerViewSchema } from './scan-customer.ts';
import { CustomerDisplaySettingsSchema } from './scan-customer-display.ts';
import { KioskViewSchema } from './scan-kiosk.ts';
import { ScreenShaSchema } from './scan-screen.ts';

/**
 * One settings system for every door screen (unified settings §2): the read side. Write routes and
 * audit actions stay per layer; these shapes describe what the Console reads and previews.
 */

export const SCREEN_KINDS = ['scanner', 'operator', 'customer', 'kiosk'] as const;
export const ScreenKindSchema = z.enum(SCREEN_KINDS);
export type ScreenKind = z.infer<typeof ScreenKindSchema>;

/** The scope ladder, general to specific. `template` is a content layer that wins only the fields it owns. */
export const LEVELS = ['org', 'session', 'device', 'template'] as const;
export const LevelSchema = z.enum(LEVELS);
export type Level = z.infer<typeof LevelSchema>;
/** The level one sheet edits; a template is edited in the designer, never in a sheet. */
export const SheetLevelSchema = LevelSchema.exclude(['template']);
export type SheetLevel = z.infer<typeof SheetLevelSchema>;
/** Where a value came from: a level, the built-in default, the preset, or the scanner row's setup default. */
export const SourceSchema = z.union([LevelSchema, z.enum(['default', 'preset', 'setup'])]);
export type Source = z.infer<typeof SourceSchema>;

/** Sheet sections, in the fixed order every kind shows them; a kind omits what it lacks. */
export const SCREEN_SECTIONS = [
  'look',
  'input',
  'lookup',
  'identify',
  'modules',
  'verdict',
  'words',
  'routes',
  'timing',
  'screen',
  'arrangement',
  'accepted',
] as const;
export type ScreenSection = (typeof SCREEN_SECTIONS)[number];

/** What a device must have for a group to show; a group it lacks is listed as "Not on this device". */
export const SCREEN_CAPABILITIES = ['camera', 'reader', 'nfc', 'keyboard', 'touch'] as const;
export const ScreenCapabilitySchema = z.enum(SCREEN_CAPABILITIES);
export type ScreenCapability = z.infer<typeof ScreenCapabilitySchema>;

/** A group key: one name a group spec, the view and a preview draft share. */
export const GroupKeySchema = z
  .string()
  .min(1)
  .max(40)
  .regex(/^[a-z][A-Za-z0-9]*$/);

/**
 * One settings group of a kind. Setting it at a level writes all its `keys` there; a lower level
 * replaces them whole. Merges other than that (accepted codes, kiosk security) are server functions.
 */
export interface GroupSpec<K extends string = string> {
  key: K;
  section: ScreenSection;
  /** Top-level settings keys the group writes. */
  keys: readonly string[];
  /** Levels the group accepts, general to specific. */
  levels: readonly Level[];
  /** Plan gate: the group stays visible as "Included from <plan>" when the org lacks it. */
  gate?: EntitlementKey;
  needs?: ScreenCapability;
  /** The server resolves it strictest per field; never presetable. */
  security?: 'strictest';
  presetable: boolean;
  /** Copy key for what null or absent means at the device level (e.g. "Same as session hours"). */
  nullMeans?: string;
  schema: z.ZodType;
}

/** Scenes (Rebranding): Buddy's opt-in animations on guest screens. Every preset is `off`. */
export const SCREEN_SCENES = ['off', 'idle', 'lively'] as const;
export const ScreenScenesSchema = z.enum(SCREEN_SCENES);
export type ScreenScenes = z.infer<typeof ScreenScenesSchema>;
/** Kinds that carry the scenes row; staff kinds never do. */
export const SCENES_KINDS = ['customer', 'kiosk'] as const satisfies readonly ScreenKind[];
export const SCENES_GROUP = {
  key: 'scenes',
  section: 'screen',
  keys: ['scenes'],
  levels: ['org', 'session', 'device'],
  presetable: false,
  schema: ScreenScenesSchema,
} as const satisfies GroupSpec<'scenes'>;

/** A server-merged value in words: "Effective: QR, LiveCode · Org ∩ Session". The Console never merges. */
export const EffectiveLineSchema = z.strictObject({
  label: PlainLineSchema(40),
  value: PlainLineSchema(120),
  sources: z.array(SourceSchema).min(1).max(4),
  rule: z.enum(['intersect', 'strictest', 'most_specific', 'replace']),
});
export type EffectiveLine = z.infer<typeof EffectiveLineSchema>;

/** What the device or screen reports, for "Auto · now Landscape 1920×1080". */
export const ScreenViewportSchema = z.strictObject({
  width: z.number().int().min(1).max(32768),
  height: z.number().int().min(1).max(32768),
});
export const ScreenOrientationSchema = z.enum(['landscape', 'portrait']);
export const ScreenResolutionSchema = z.strictObject({
  viewport: ScreenViewportSchema,
  orientation: ScreenOrientationSchema,
});
export type ScreenResolution = z.infer<typeof ScreenResolutionSchema>;

/** Preset ids differ per kind (setup, Marquee, Lobby, arrangement); names come from copy. */
export const ScreenPresetIdSchema = z
  .string()
  .min(1)
  .max(40)
  .regex(/^[a-z][a-z0-9_-]*$/);

export const SettingsGroupViewSchema = z.strictObject({
  key: GroupKeySchema,
  /** The level the value comes from; equal to the sheet's level when this level overrides. */
  source: SourceSchema,
  value: JsonSchema,
  /** What Reset would fall back to, and its source. */
  parentValue: JsonSchema,
  parentSource: SourceSchema,
  levels: z.array(LevelSchema).min(1).max(LEVELS.length),
  gate: z.strictObject({ plan: z.enum(PLAN_IDS), included: z.boolean() }).optional(),
  /** `capability`: listed in the footer; `platform`: not shown at all. */
  hidden: z.enum(['capability', 'platform']).optional(),
  effective: z.array(EffectiveLineSchema).max(8).optional(),
  /** The server fell back for this group (`kiosk.resolve_fallback`); `from` is the level it used. */
  warning: z.strictObject({ code: z.literal('resolve_fallback'), from: SourceSchema }).optional(),
});
export type SettingsGroupView = z.infer<typeof SettingsGroupViewSchema>;

export const SettingsPresetViewSchema = z.strictObject({
  id: ScreenPresetIdSchema,
  source: SourceSchema,
  /** Diffed against the preset on read, never stored. */
  edited: z.boolean(),
  /** For `auto`: what it resolved to on the device, and the reported screen. */
  auto: ScreenResolutionSchema.extend({ resolved: ScreenPresetIdSchema }).optional(),
});

/** `GET /screen-settings` query. No deviceId reads the session level; no sessionId reads the org level. */
export const ScreenSettingsQuerySchema = z
  .strictObject({
    orgId: IdSchema,
    kind: ScreenKindSchema,
    sessionId: IdSchema.optional(),
    deviceId: IdSchema.optional(),
  })
  .refine((q) => q.sessionId !== undefined || q.deviceId === undefined, {
    message: 'A device is read inside its session.',
    path: ['sessionId'],
  });
export type ScreenSettingsQuery = z.infer<typeof ScreenSettingsQuerySchema>;

export const SettingsViewSchema = z.strictObject({
  kind: ScreenKindSchema,
  level: SheetLevelSchema,
  /** The level's write revision; a stale save is refused with 409. */
  revision: z.number().int().nonnegative(),
  /** Null where the level has no preset (org, or a kind's session). */
  preset: SettingsPresetViewSchema.nullable(),
  groups: z.array(SettingsGroupViewSchema).max(40),
});
export type SettingsView = z.infer<typeof SettingsViewSchema>;

/** `GET /screen-presets?kind=`: ids only, 9 per kind, in tile order. */
export const ScreenPresetSchema = z.strictObject({
  id: ScreenPresetIdSchema,
  kind: ScreenKindSchema,
  /** Groups the preset fills; Apply lists them as "Replaces: …". Never a security group. */
  replaces: z.array(GroupKeySchema).max(20),
  /** Live presets follow later preset changes; stamped ones are copied at apply and diffed. */
  semantics: z.enum(['live', 'stamped']),
});
export type ScreenPreset = z.infer<typeof ScreenPresetSchema>;
export const ScreenPresetListSchema = z.strictObject({
  kind: ScreenKindSchema,
  items: z.array(ScreenPresetSchema).length(9),
});
export type ScreenPresetList = z.infer<typeof ScreenPresetListSchema>;

/** Preview states per kind: the pane's tabs. */
export const STAFF_PREVIEW_STATES = ['ready', 'ok', 'heads_up', 'refused', 'lookup'] as const;
/** What the customer preview draws: one verdict slot, or the idle (`ready`) and review bodies. */
export const PREVIEW_STATES = ['in', 'out', 'value', 'hold', 'desk', 'ready', 'review'] as const;
export const KIOSK_PREVIEW_STATES = [
  'attract',
  'checking',
  'welcome',
  'see_desk',
  'find_me',
  'walk_in',
  'help',
  'paused',
  'closed',
  'locked',
  'offline',
] as const;

/** `POST /scan/devices/{id}/customer-display/preview` (S1b): unsaved settings over a made-up scan. Kept one deploy. */
export const CustomerDisplayPreviewRequestSchema = z.strictObject({
  /** The console's organization: a device token is refused, so the admin scope is the only one. */
  scope: ScanAdminScopeSchema,
  settings: CustomerDisplaySettingsSchema,
  sample: z.strictObject({
    state: z.enum(PREVIEW_STATES),
    firstName: PlainLineSchema(24).optional(),
    /** Which of the rules in `verdict.routes` apply, as a scan of that template or zone would. */
    templateId: IdSchema.optional(),
    zoneId: IdSchema.optional(),
    until: PlainLineSchema(24).optional(),
    partial: z.literal(true).optional(),
  }),
});
export type CustomerDisplayPreviewRequest = z.infer<typeof CustomerDisplayPreviewRequestSchema>;

/** The view the device would be sent, and the mask shas its `ScreenInfo.marks` would list. */
export const CustomerDisplayPreviewSchema = z.strictObject({
  view: ScanCustomerViewSchema,
  marks: z.array(ScreenShaSchema).max(4),
});
export type CustomerDisplayPreview = z.infer<typeof CustomerDisplayPreviewSchema>;

const previewAt = z.strictObject({ sessionId: IdSchema.optional(), deviceId: IdSchema.optional() });
const draft = z.strictObject({ groups: z.record(GroupKeySchema, JsonSchema) });
const requestOf = <K extends ScreenKind, S extends readonly [string, ...string[]]>(
  kind: K,
  states: S,
) =>
  z.strictObject({
    orgId: IdSchema,
    kind: z.literal(kind),
    at: previewAt,
    draft,
    sample: z.strictObject({ state: z.enum(states) }),
  });

/**
 * `POST /screen-preview`: a draft over `SCREEN_SAMPLE` at a level. Handlers render the fixed sample
 * only: no live template, holder or pass, and nothing is written.
 */
export const ScreenPreviewRequestSchema = z.discriminatedUnion('kind', [
  requestOf('scanner', STAFF_PREVIEW_STATES),
  requestOf('operator', STAFF_PREVIEW_STATES),
  requestOf('customer', PREVIEW_STATES),
  requestOf('kiosk', KIOSK_PREVIEW_STATES),
]);
export type ScreenPreviewRequest = z.infer<typeof ScreenPreviewRequestSchema>;

const marks = z.array(ScreenShaSchema).max(4);
/** The reported screen for the "Auto · now" readout; null before the device has reported one. */
const resolution = ScreenResolutionSchema.nullable();
/** Staff kinds: the outcome card, or null on Ready and Look-up. */
const staffPreview = <K extends 'scanner' | 'operator'>(kind: K) =>
  z.strictObject({ kind: z.literal(kind), view: ScanOutcomeSchema.nullable(), marks, resolution });

export const ScreenPreviewSchema = z.discriminatedUnion('kind', [
  staffPreview('scanner'),
  staffPreview('operator'),
  z.strictObject({ kind: z.literal('customer'), view: ScanCustomerViewSchema, marks, resolution }),
  /** Null on the client-only states (attract, checking, find me, walk-in, help, offline). */
  z.strictObject({ kind: z.literal('kiosk'), view: KioskViewSchema.nullable(), marks, resolution }),
]);
export type ScreenPreview = z.infer<typeof ScreenPreviewSchema>;
