// The settings kit's view types. They are C1's Read types (`src/shared/contracts/scan-settings-*.ts`,
// wp/C1-settings-view): the Console parses responses with `SettingsViewReadSchema`, so a source can be
// 'unknown' and a value is always present. Nothing is mirrored; only what the view does not carry
// (a group's security rule and whether a preset may fill it) comes from `adapter.ts`.
import type {
  Level,
  ScreenKind,
  ScreenResolution,
  SecurityRule,
  SettingsGroupViewRead,
  SettingsViewRead,
  SheetLevel,
} from '../../../shared/contracts/scan-settings-view.ts';

export type { Level, ScreenKind, ScreenResolution, SecurityRule, SheetLevel };

/** Where a group's effective value comes from; 'unknown' is what the read twin gives a source it cannot read. */
export type Source = SettingsGroupViewRead['source'];

/** One server-computed line: "Effective: QR, LiveCode · org ∩ session". The kit never merges. */
export type EffectiveLine = NonNullable<SettingsGroupViewRead['effective']>[number];
export type FieldView = NonNullable<SettingsGroupViewRead['fields']>[number];
/** A plan gate: the key the org lacks, the first plan that includes it (null when only an add-on sells it), and that add-on. */
export type SettingsGate = NonNullable<SettingsGroupViewRead['gate']>;
export type SettingsPresetView = SettingsViewRead['presets'][number];

/** What the kit needs beyond C1's group view: `adapter.ts` fills these from the group specs. */
export interface GroupExtras {
  /** A template-owned field: read-only, with the template's name. */
  templateName?: string;
  /** Marks a security group by its merge rule ('unknown': a rule this build cannot read, merged as deny). Never presetable, never overridden here. */
  security?: SecurityRule | 'unknown';
  presetable?: boolean;
}

export type GroupView = SettingsGroupViewRead & GroupExtras;

/** C1's `SettingsViewRead`, its groups carrying the adapter's extras. */
export type SettingsView = Omit<SettingsViewRead, 'groups'> & { groups: readonly GroupView[] };

export const SOURCE_LABEL: Record<Source, string> = {
  default: 'Default',
  preset: 'Preset',
  unknown: 'Other',
  setup: 'Setup',
  org: 'Org',
  session: 'Session',
  device: 'Device',
  template: 'Template',
};

export type PreviewStep = 'idle' | 'scan' | 'verdict';
export const PREVIEW_STEPS: readonly PreviewStep[] = ['idle', 'scan', 'verdict'];
