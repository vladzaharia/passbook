import type {
  GroupSpec,
  Level,
  ScreenKind,
  SettingsGroupView,
  SettingsPresetView,
} from '../../../shared/contracts/scan-settings-view.ts';
import { galleryIds } from '../../../shared/contracts/scan-settings-view.ts';
import { arrangementKeyOrAuto } from '../../../shared/scan-arrangements.ts';
import { presetReplaces } from '../../../shared/scan-device-presets.ts';
import { PRESET_SPECS, type PresetSpec } from '../../../shared/scan-setup-presets.ts';
import { CREATION_SETTINGS } from './scanning-session-insert.ts';
import { valueAt } from './settings-view-staff-resolve.ts';

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** What an arrangement preset stores: the key, in its one replaced group. */
const presetValues = (id: string): Record<string, unknown> => ({ arrangement: id });

/** The arrangement gallery: the key is the whole preset, so it is edited only when the value is not that key. */
function arrangementPreset(
  kind: ScreenKind,
  group: SettingsGroupView | undefined,
): SettingsPresetView | null {
  if (!group) return null;
  const id = arrangementKeyOrAuto(group.value);
  if (!galleryIds(kind, 'arrangement')?.includes(id)) return null;
  return {
    gallery: 'arrangement',
    id,
    source: group.source,
    edited: !same(presetValues(id).arrangement, group.value),
  };
}

/**
 * The look gallery stores no preset id until S5 stamps one, so a preset is inferred only when every group it
 * replaces holds exactly its value at this level and at least one of those values is a real choice, not what
 * creation stored. Anything else reads as no preset. An inferred preset is never `edited`; that needs the stamp.
 */
function lookPreset(
  kind: ScreenKind,
  level: Level,
  specs: readonly GroupSpec[],
  groups: readonly SettingsGroupView[],
): SettingsPresetView | null {
  let best: { id: string; size: number } | null = null;
  for (const id of galleryIds(kind, 'look') ?? []) {
    const spec = (PRESET_SPECS as Readonly<Record<string, PresetSpec | undefined>>)[id];
    if (!spec?.fills) continue;
    const expected = presetReplaces(spec, level).flatMap((key) => {
      const paths = specs.find((s) => s.key === key)?.paths;
      const value = paths ? valueAt(spec.more, paths) : undefined;
      return paths && value !== undefined ? [{ key, paths, value }] : [];
    });
    if (expected.length === 0) continue;
    const exact = expected.every(({ key, value }) => {
      const group = groups.find((g) => g.key === key);
      return group?.source === level && same(group.value, value);
    });
    const chosen = expected.some(
      ({ paths, value }) => !same(valueAt(CREATION_SETTINGS, paths), value),
    );
    if (exact && chosen && (!best || expected.length > best.size))
      best = { id, size: expected.length };
  }
  return best ? { gallery: 'look', id: best.id, source: level, edited: false } : null;
}

/** The presets a sheet shows, one per gallery its level sets; `edited` is a diff for arrangement; look presets are never edited. */
export function presetsFor(
  kind: ScreenKind,
  level: Level,
  specs: readonly GroupSpec[],
  groups: readonly SettingsGroupView[],
): SettingsPresetView[] {
  const found = [
    arrangementPreset(
      kind,
      groups.find((g) => g.key === 'arrangement'),
    ),
    lookPreset(kind, level, specs, groups),
  ];
  return found.filter((p): p is SettingsPresetView => p !== null);
}
