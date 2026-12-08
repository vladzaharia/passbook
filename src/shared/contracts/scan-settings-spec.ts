import { z } from 'zod';
import type { EntitlementKey } from './entitlements.ts';
import type { Level, ScreenCapability, ScreenKind, ScreenSection } from './scan-settings-base.ts';
import { BrightnessSettingsSchema } from './screen-brightness.ts';

/**
 * Server-side merges for security groups, strictest per field. `role_max`: the lowest role ceiling
 * wins. `min`: the smallest number wins. `cidr_subset`: the intersection of the network lists; an
 * empty intersection is DENY (no network admitted, "Effective: none"), never "any network". An
 * unknown rule, or a value that fails to parse, also resolves to DENY.
 */
export const SECURITY_RULES = ['role_max', 'min', 'cidr_subset'] as const;
export type SecurityRule = (typeof SECURITY_RULES)[number];

/** A draft's values by group key, as a sheet or a preview holds them. */
export type SettingsDraft = Readonly<Record<string, unknown>>;

interface GroupSpecBase<K extends string> {
  /** Logical name shared by the spec, the view and a draft; never a storage path. */
  key: K;
  section: ScreenSection;
  /**
   * Stored paths the group owns, dotted, relative to the kind's settings object at each level
   * (`verdict.slots`, `verdict.routes`). Setting the group at a level writes each path whole; a
   * more specific level replaces each path whole, and Reset clears only these paths. Groups may
   * share a parent (`verdict`) but never a path or a path's prefix (`overlappingPaths`).
   */
  paths: readonly string[];
  /** Where a level stores the group when it differs from `paths` (session `customer.verdict.words`). */
  pathsAt?: Partial<Record<Level, readonly string[]>>;
  /** Plan gate: the group stays visible as "Included from <plan>" when the org lacks it. */
  gate?: EntitlementKey;
  needs?: ScreenCapability;
  /** Copy key for what null or absent means at the device level (e.g. "Same as session hours"). */
  nullMeans?: string;
  /**
   * Shown only while this holds for the draft (scenes while Buddy is on). Shared code, not on the
   * wire: the server omits the group from the view under the same rule.
   */
  shownWhen?: (draft: SettingsDraft) => boolean;
  schema: z.ZodType;
}

/** A security group is never presetable and never set by a template. */
type SecurityGroup = {
  security: SecurityRule;
  presetable: false;
  /** Levels the group accepts, general to specific. */
  levels: readonly Exclude<Level, 'template'>[];
};
type PlainGroup = { security?: never; presetable: boolean; levels: readonly Level[] };

/**
 * One settings group of a kind. Merges other than "most specific path wins" (accepted codes,
 * security) are server functions; the Console never merges.
 */
export type GroupSpec<K extends string = string> = GroupSpecBase<K> & (SecurityGroup | PlainGroup);

/** Buddy on the screen: on by default, off on the Queue and Compact presets; absent on white-label. */
export const BUDDY_GROUP = {
  key: 'buddy',
  section: 'screen',
  paths: ['display.customer.buddy'],
  levels: ['org', 'session', 'device'],
  presetable: true,
  schema: z.boolean(),
} as const satisfies GroupSpec<'buddy'>;

/** Scenes (Rebranding): Buddy's opt-in animations on guest screens. Every preset is `off`. */
export const SCREEN_SCENES = ['off', 'idle', 'lively'] as const;
export const ScreenScenesSchema = z.enum(SCREEN_SCENES);
export type ScreenScenes = z.infer<typeof ScreenScenesSchema>;
/** Kinds that carry the scenes row; staff kinds never do. */
export const SCENES_KINDS = ['customer', 'kiosk'] as const satisfies readonly ScreenKind[];
/** Right after Buddy; hidden while Buddy resolves off, so a draft with Buddy off drops it too. */
export const SCENES_GROUP = {
  key: 'scenes',
  section: 'screen',
  paths: ['display.customer.scenes'],
  levels: ['org', 'session', 'device'],
  presetable: false,
  shownWhen: (draft: SettingsDraft) => draft[BUDDY_GROUP.key] !== false,
  schema: ScreenScenesSchema,
} as const satisfies GroupSpec<'scenes'>;

/** Kinds that carry the brightness row: the handhelds leave the backlight to the OS. */
export const BRIGHTNESS_KINDS = ['customer', 'kiosk'] as const satisfies readonly ScreenKind[];
/** Screen brightness (G15 section 5): one object per level, replaced whole; never filled by a preset. */
export const BRIGHTNESS_GROUP = {
  key: 'brightness',
  section: 'screen',
  paths: ['screen.brightness'],
  levels: ['org', 'session', 'device'],
  presetable: false,
  schema: BrightnessSettingsSchema,
} as const satisfies GroupSpec<'brightness'>;

/** The groups shown for a draft: drops those whose `shownWhen` fails. */
export const shownGroups = <S extends GroupSpec>(specs: readonly S[], draft: SettingsDraft) =>
  specs.filter((spec) => spec.shownWhen?.(draft) ?? true);

/** A preset's claim on groups, as `ScreenPreset.replaces` carries it. */
export interface PresetReplaces {
  id: string;
  replaces: readonly string[];
}

/**
 * Why a preset cannot fill its `replaces`: an unknown group, a security group or a group that is
 * not presetable, or, given the `level` the preset applies at, a group not stored there. Empty means it may. Servers check every gallery entry with it in tests.
 */
export const checkPresetReplaces = (
  specs: readonly GroupSpec[],
  preset: PresetReplaces,
  level?: Level,
): string[] => {
  const byKey = new Map(specs.map((spec) => [spec.key, spec]));
  const problems: string[] = [];
  for (const key of preset.replaces) {
    const spec = byKey.get(key);
    if (!spec) problems.push(`${preset.id}: no group ${key}`);
    else if (spec.security) problems.push(`${preset.id}: ${key} is a security group`);
    else if (!spec.presetable) problems.push(`${preset.id}: ${key} is not presetable`);
    else if (level && !(spec.levels as readonly Level[]).includes(level))
      problems.push(`${preset.id}: ${key} is not stored at ${level}`);
  }
  return problems;
};

const pathsOf = (spec: GroupSpec, level: Level) => spec.pathsAt?.[level] ?? spec.paths;
const overlaps = (a: string, b: string) =>
  a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`);

/** Pairs of groups that would write the same stored path at a level both accept. Empty is valid. */
export const overlappingPaths = (specs: readonly GroupSpec[]): [string, string][] => {
  const found: [string, string][] = [];
  specs.forEach((a, i) => {
    for (const b of specs.slice(i + 1)) {
      const levelsOfB: readonly Level[] = b.levels;
      const shared = (a.levels as readonly Level[]).filter((level) => levelsOfB.includes(level));
      const clash = shared.some((level) =>
        pathsOf(a, level).some((pa) => pathsOf(b, level).some((pb) => overlaps(pa, pb))),
      );
      if (clash) found.push([a.key, b.key]);
    }
  });
  return found;
};
