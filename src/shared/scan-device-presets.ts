import type { ScreenPreset, ScreenPresetList } from './contracts/scan-settings-presets.ts';
import { ARRANGEMENT_IDS, type ArrangementId } from './contracts/scan-settings-presets.ts';
import type { ScanSetupPreset } from './contracts/scan-setup-intent.ts';
import type { StaffScreenKind } from './scan-settings-groups.ts';
import { PRESET_SPECS, type PresetSpec } from './scan-setup-presets.ts';

/** The groups a `more` setting fills; `customer` is the Marquee kind's, never a Scanner or Operator group. */
const MORE_GROUP: Readonly<Record<string, string | undefined>> = {
  checkIn: 'admission',
  flow: 'flow',
  lookup: 'lookup',
  showPhoto: 'photo',
  hardLimit: 'hardLimit',
  customer: undefined,
};

/** The group keys a setup preset fills, derived from its spec: `more`, its devices' reader and direction, the offline list. */
export const presetReplaces = (spec: PresetSpec): string[] => {
  const keys = new Set<string>();
  for (const key of Object.keys(spec.more)) {
    const group = MORE_GROUP[key];
    if (group) keys.add(group);
  }
  if (spec.devices.some((d) => d.reader !== undefined)) keys.add('reader');
  if (spec.devices.some((d) => d.direction !== undefined)) keys.add('direction');
  if (spec.offlineList) for (const key of ['offline', 'whenOffline']) keys.add(key);
  return [...keys];
};

/** Device presets of a staff kind, in tile order: the nine setup presets, stamped. Ids only; names come from copy. */
export const devicePresets = (kind: StaffScreenKind): ScreenPreset[] =>
  (Object.keys(PRESET_SPECS) as ScanSetupPreset[]).map((id) => ({
    id,
    kind,
    gallery: 'look',
    replaces: presetReplaces(PRESET_SPECS[id]),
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
