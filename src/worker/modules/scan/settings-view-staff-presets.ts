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
import { PRESET_SPECS } from '../../../shared/scan-setup-presets.ts';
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
 * The look gallery stores no preset id, so the id is inferred from the values stored at this level:
 * the preset whose replaced groups all match, else the one matching the largest share, then the most groups (gallery order breaks a tie),
 * the latter marked edited. A preset that fills nothing, or matches no group, is never inferred.
 */
function lookPreset(
  kind: ScreenKind,
  level: Level,
  specs: readonly GroupSpec[],
  groups: readonly SettingsGroupView[],
): SettingsPresetView | null {
  const ids = galleryIds(kind, 'look');
  let best: { id: string; matched: number; total: number } | null = null;
  for (const [id, spec] of Object.entries(PRESET_SPECS)) {
    if (!spec.fills || !ids?.includes(id)) continue;
    const expected = presetReplaces(spec, level).flatMap((key) => {
      const paths = specs.find((s) => s.key === key)?.paths;
      const value = paths ? valueAt(spec.more, paths) : undefined;
      return value === undefined ? [] : [[key, value] as const];
    });
    if (expected.length === 0) continue;
    const matched = expected.filter(([key, value]) => {
      const group = groups.find((g) => g.key === key);
      return group?.source === level && same(group.value, value);
    }).length;
    const better =
      !best ||
      matched / expected.length > best.matched / best.total ||
      (matched / expected.length === best.matched / best.total && matched > best.matched);
    if (matched > 0 && better) best = { id, matched, total: expected.length };
  }
  if (!best) return null;
  return { gallery: 'look', id: best.id, source: level, edited: best.matched < best.total };
}

/** The presets a sheet shows, one per gallery its level sets; `edited` is always a diff, never stored. */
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
