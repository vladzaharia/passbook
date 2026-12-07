import { z } from 'zod';
import { IdSchema } from './common.ts';
import { EntitlementKeySchema, EntitlementPresetSchema } from './entitlements.ts';

/**
 * One settings system for every door screen (unified settings §2): the names every part shares.
 * The view is in `scan-settings-view.ts`, group specs in `-spec`, galleries in `-presets`, previews
 * in `-preview`, and the tolerant client shapes in `-read`. Servers and their tests parse with the
 * strict schemas; the Console parses responses with the `*ReadSchema` twins.
 */

export const SCREEN_KINDS = ['scanner', 'operator', 'customer', 'kiosk'] as const;
export const ScreenKindSchema = z.enum(SCREEN_KINDS);
export type ScreenKind = z.infer<typeof ScreenKindSchema>;

/**
 * The scope ladder, general to specific. `setup` is the scanner row's own layer (Scanner, Operator,
 * Marquee: `scanners.settings.display`); a session's settings and its device override sit above it.
 * A kiosk has no `setup` sheet: its `device` level is the scanner row (`scanners.settings.kiosk`).
 * `template` is a content layer that wins only the fields it owns.
 */
export const LEVELS = ['org', 'setup', 'session', 'device', 'template'] as const;
export const LevelSchema = z.enum(LEVELS);
export type Level = z.infer<typeof LevelSchema>;
/** The level one sheet edits; a template is edited in the designer, never in a sheet. */
export const SheetLevelSchema = LevelSchema.exclude(['template']);
export type SheetLevel = z.infer<typeof SheetLevelSchema>;
/** Where a value came from: a level, the built-in default, or the applied preset. */
export const SourceSchema = z.union([LevelSchema, z.enum(['default', 'preset'])]);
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

/** A group or field key: one logical name a group spec, the view and a preview draft share. */
export const GroupKeySchema = z
  .string()
  .min(1)
  .max(40)
  .regex(/^[a-z][A-Za-z0-9]*$/);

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

/** Preset ids differ per gallery (setup, arrangement, Marquee, Lobby, verdict style); names come from copy. */
export const ScreenPresetIdSchema = z
  .string()
  .min(1)
  .max(40)
  .regex(/^[a-z][a-z0-9_-]*$/);

/** Which layer a read or a preview is at. */
export interface SettingsAt {
  kind: ScreenKind;
  level: SheetLevel;
  sessionId?: string;
  deviceId?: string;
}

/**
 * The ids each level takes: org none; session its session; setup its scanner row only (never a
 * kiosk, whose scanner row is its device level); device the scanner inside its session.
 */
export const refineSettingsAt = (
  at: SettingsAt,
  ctx: z.RefinementCtx,
  base: readonly string[] = [],
) => {
  const session = at.sessionId !== undefined;
  const device = at.deviceId !== undefined;
  const want = {
    org: [false, false],
    session: [true, false],
    setup: [false, true],
    device: [true, true],
  }[at.level];
  if (session !== want[0])
    ctx.addIssue({
      code: 'custom',
      path: [...base, 'sessionId'],
      message: want[0] ? 'Name the session.' : 'This level takes no session.',
    });
  if (device !== want[1])
    ctx.addIssue({
      code: 'custom',
      path: [...base, 'deviceId'],
      message: want[1] ? 'Name the device.' : 'This level takes no device.',
    });
  if (at.kind === 'kiosk' && at.level === 'setup')
    ctx.addIssue({
      code: 'custom',
      path: [...base, 'level'],
      message: 'A kiosk is set at its device level.',
    });
};

/** The id fields of a level reference. */
export const settingsAtShape = {
  level: SheetLevelSchema,
  sessionId: IdSchema.optional(),
  deviceId: IdSchema.optional(),
};

/** How the server merged a value. `deny`: a `cidr_subset` intersection came out empty ("Effective: none"). */
export const EFFECTIVE_RULES = [
  'intersect',
  'strictest',
  'most_specific',
  'replace',
  'deny',
] as const;

/**
 * A plan gate, shaped like a device-type option (`scan-device-type.ts`): the key the org lacks, the
 * first plan that includes it (null when only an add-on sells it), and that add-on.
 */
export const SettingsGateSchema = z.strictObject({
  key: EntitlementKeySchema,
  included: z.boolean(),
  includedFrom: EntitlementPresetSchema.nullable(),
  addonId: z.string().min(1).max(64).optional(),
});
