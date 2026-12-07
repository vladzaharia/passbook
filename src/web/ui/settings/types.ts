// The settings kit's view types. Names mirror C1's `src/shared/contracts/scan-settings-view.ts`
// (wp/C1-settings-view @ aebdb754f8, final; split across scan-settings-{base,spec,presets,view,read}.ts).
// Swap for imports once it is on main. The kit reads the tolerant twin's output, so a source can be 'unknown'.

/** A level a group can be written at. */
export type Level = 'org' | 'setup' | 'session' | 'device' | 'template';
/** The levels a sheet edits: a template is read-only here. */
export type SheetLevel = Exclude<Level, 'template'>;
/** Where a group's effective value comes from; 'unknown' is what the read twin gives a source it cannot read. */
export type Source = Level | 'default' | 'preset' | 'unknown';
export type ScreenKind = 'scanner' | 'operator' | 'customer' | 'kiosk';

/** One server-computed line: "Effective: QR, LiveCode · org ∩ session". The kit never merges. */
export interface EffectiveLine {
  /** "Exit", "Accepted codes". */
  label: string;
  value: string;
  /** The sources that produced it. */
  sources: readonly Source[];
  rule: 'intersect' | 'strictest' | 'most_specific' | 'replace' | 'deny' | 'unknown';
}

export interface ScreenResolution {
  viewport: { width: number; height: number };
  orientation: 'landscape' | 'portrait';
}

export interface FieldView {
  key: string;
  source: Source;
  value: unknown;
  /** A template-owned row carries its template's name. */
  template?: { name: string };
}

/** A plan gate: the key the org lacks, the first plan that includes it (null when only an add-on sells it), and that add-on. */
export interface SettingsGate {
  key: string;
  included: boolean;
  includedFrom: string | null;
  addonId?: string;
}

/** How the server merges a security group. */
export type SecurityRule = 'role_max' | 'min' | 'cidr_subset';

export interface SettingsGroupView {
  key: string;
  source: Source;
  /** What the parent level resolves to, as the server read it. */
  parentSource: Source;
  levels: readonly Level[];
  /** C1's group value and its parent's: opaque to the kit, which only passes them to the adapter. */
  value?: unknown;
  parentValue?: unknown;
  /** Optional per-row breakdown (C1 F1): a source chip per row when present, e.g. Words rows. */
  fields?: readonly FieldView[];
  /** A plan gate: the group stays visible as "Included from <plan>" when not included. */
  gate?: SettingsGate;
  /** Listed in the footer line. A platform-off group is absent from the view, never marked. */
  hidden?: 'capability';
  effective?: readonly EffectiveLine[];
  /** A server fallback: the value shown is not the one stored. */
  warning?: { code: 'resolve_fallback'; from: Source };
}

/** What the kit needs beyond C1's group view: the adapter fills these from the group registry. */
export interface GroupExtras {
  /** A template-owned field: read-only, with the template's name. */
  templateName?: string;
  /** Marks a security group by its merge rule. Never presetable, never in an apply diff. */
  security?: SecurityRule;
  presetable?: boolean;
}

export type GroupView = SettingsGroupView & GroupExtras;

export interface SettingsPresetView {
  /** The gallery this preset belongs to. */
  gallery: string;
  id: string;
  source: Source;
  /** Diffed against the preset by the server, never stored. */
  edited: boolean;
  auto?: ScreenResolution & { resolved: string };
}

/** C1's SettingsView (scan-settings-view.ts @ aebdb754f8) as the kit reads it. */
export interface SettingsView {
  kind: ScreenKind;
  /** The level this sheet edits. */
  level: SheetLevel;
  revision: number;
  /** One per gallery the level sets; empty where it sets none. */
  presets: readonly SettingsPresetView[];
  groups: readonly GroupView[];
}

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
