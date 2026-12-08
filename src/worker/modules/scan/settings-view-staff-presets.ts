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
 * The look gallery stores no preset id until S5 stamps one, so a preset is inferred from the values alone: the
 * values a preset sets that differ from what creation stored must equal, key for key, the values this level
 * stores that differ from it. Zero or several matches read as no preset, so a creation default never names one.
 * An inferred preset is never `edited`; that needs the stamp.
 */
function lookPreset(
  kind: ScreenKind,
  level: Level,
  specs: readonly GroupSpec[],
  groups: readonly SettingsGroupView[],
): SettingsPresetView | null {
  const chosenAt = (key: string, value: unknown): boolean => {
    const paths = specs.find((s) => s.key === key)?.paths;
    return !!paths && !same(valueAt(CREATION_SETTINGS, paths), value);
  };
  const candidates: { id: string; chosen: Map<string, unknown> }[] = [];
  const touched = new Set<string>();
  for (const id of galleryIds(kind, 'look') ?? []) {
    const spec = (PRESET_SPECS as Readonly<Record<string, PresetSpec | undefined>>)[id];
    if (!spec?.fills) continue;
    const chosen = new Map<string, unknown>();
    for (const key of presetReplaces(spec, level)) {
      touched.add(key);
      const paths = specs.find((s) => s.key === key)?.paths;
      const value = paths ? valueAt(spec.more, paths) : undefined;
      if (value !== undefined && chosenAt(key, value)) chosen.set(key, value);
    }
    if (chosen.size > 0) candidates.push({ id, chosen });
  }
  const stored = new Map<string, unknown>();
  for (const group of groups)
    if (touched.has(group.key) && group.source === level && chosenAt(group.key, group.value))
      stored.set(group.key, group.value);
  const matches = candidates.filter(
    ({ chosen }) =>
      chosen.size === stored.size &&
      [...chosen].every(([key, value]) => same(stored.get(key), value)),
  );
  const only = matches.length === 1 ? matches[0] : undefined;
  return only ? { gallery: 'look', id: only.id, source: level, edited: false } : null;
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
