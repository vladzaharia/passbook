import type { Level } from './contracts/scan-settings-base.ts';
import type { ScreenPreset, ScreenPresetList } from './contracts/scan-settings-presets.ts';
import { ARRANGEMENT_IDS, type ArrangementId } from './contracts/scan-settings-presets.ts';
import type { ScanSetupPreset } from './contracts/scan-setup-intent.ts';
import { type StaffScreenKind, scanSettingsGroups } from './scan-settings-groups.ts';
import { PRESET_SPECS, type PresetSpec } from './scan-setup-presets.ts';

const GROUPS = scanSettingsGroups('scanner');

/** Session settings owned by another kind's screen (the guest block and the session's `display.customer` are the Marquee's), so no staff group. */
export const OTHER_KIND: ReadonlySet<string> = new Set(['customer', 'display']);

/** The group that owns a stored setting path (`checkIn.validFrom`, `lookup`). Throws on a path no group owns. */
export const groupOfSetting = (path: string): string => {
  const owners = GROUPS.filter((g) => g.paths.includes(path));
  const [owner] = owners;
  if (!owner || owners.length !== 1)
    throw new Error(`No single staff group owns the setting ${path}`);
  return owner.key;
};

/** The group keys a setup preset fills at `level`, derived from its `more` and its devices' reader and direction. */
export const presetReplaces = (spec: PresetSpec, level: Level): string[] => {
  const paths: string[] = [];
  for (const [key, value] of Object.entries(spec.more)) {
    if (OTHER_KIND.has(key)) continue;
    if (key === 'checkIn')
      for (const leaf of Object.keys(value as object)) paths.push(`checkIn.${leaf}`);
    else paths.push(key);
  }
  if (spec.devices.some((d) => d.reader !== undefined)) paths.push('reader');
  if (spec.devices.some((d) => d.direction !== undefined)) paths.push('direction');
  const keys = new Set(paths.map(groupOfSetting));
  return GROUPS.filter(
    (g) => keys.has(g.key) && (g.levels as readonly Level[]).includes(level),
  ).map((g) => g.key);
};

/** Device presets of a staff kind, in tile order: the nine setup presets, stamped. Ids only; names come from copy. */
export const devicePresets = (kind: StaffScreenKind): ScreenPreset[] =>
  (Object.keys(PRESET_SPECS) as ScanSetupPreset[]).map((id) => ({
    id,
    kind,
    gallery: 'look',
    replaces: presetReplaces(PRESET_SPECS[id], 'device'),
    semantics: 'stamped',
  }));

/** The nine arrangements as a gallery: each fills the `arrangement` group with its id. */
export const arrangementPresets = (kind: StaffScreenKind): ScreenPreset[] =>
  ARRANGEMENT_IDS.map((id: ArrangementId) => ({
    id,
    kind,
    gallery: 'arrangement',
    replaces: ['arrangement'],
    semantics: 'stamped',
  }));

/** `GET /screen-presets` for a staff kind and gallery. */
export const staffPresetList = (
  kind: StaffScreenKind,
  gallery: 'look' | 'arrangement',
): ScreenPresetList => ({
  kind,
  gallery,
  items: gallery === 'look' ? devicePresets(kind) : arrangementPresets(kind),
});
