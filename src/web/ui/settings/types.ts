// The settings kit's view types. Names mirror C1's `src/shared/contracts/scan-settings-view.ts`
// (wp/C1-settings-view @ c1c17be4b5, not final: F1 `fields[]` is a guess, re-align on its next sha); swap for imports once it is on main. Gaps: C1 groups also carry
// `value`/`parentValue` (the kit never reads them), and `gate.plan` is a PlanId there.

/** A level a group can be written at. */
export type Level = 'org' | 'session' | 'device' | 'template';
/** The levels a sheet edits: a template is read-only here. */
export type SheetLevel = Exclude<Level, 'template'>;
/** Where a group's effective value comes from. */
export type Source = Level | 'default' | 'preset' | 'setup';
export type ScreenKind = 'scanner' | 'operator' | 'customer' | 'kiosk';

/** One server-computed line: "Effective: QR, LiveCode · org ∩ session". The kit never merges. */
export interface EffectiveLine {
  /** "Exit", "Accepted codes". */
  label: string;
  value: string;
  /** The sources that produced it. */
  sources: readonly Source[];
  rule: 'intersect' | 'strictest' | 'most_specific' | 'replace';
}

export interface ScreenResolution {
  viewport: { width: number; height: number };
  orientation: 'landscape' | 'portrait';
}

export interface FieldView {
  key: string;
  source: Source;
  /** A template-owned row carries its template's name. */
  template?: { name: string };
}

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
  gate?: { plan: string; included: boolean };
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
  /** Marks a security group. Never presetable, never in an apply diff. */
  security?: boolean;
  presetable?: boolean;
}

export type GroupView = SettingsGroupView & GroupExtras;

export interface SettingsPresetView {
  id: string;
  source: Source;
  /** Diffed against the preset by the server, never stored. */
  edited: boolean;
  auto?: ScreenResolution & { resolved: string };
}

/** C1's SettingsView (scan-settings-view.ts @ c1c17be4b5) as the kit reads it. */
export interface SettingsView {
  kind: ScreenKind;
  /** The level this sheet edits. */
  level: SheetLevel;
  revision: number;
  preset: SettingsPresetView | null;
  groups: readonly GroupView[];
}

export const SOURCE_LABEL: Record<Source, string> = {
  default: 'Default',
  preset: 'Preset',
  setup: 'Setup',
  org: 'Org',
  session: 'Session',
  device: 'Device',
  template: 'Template',
};

export type PreviewStep = 'idle' | 'scan' | 'verdict';
export const PREVIEW_STEPS: readonly PreviewStep[] = ['idle', 'scan', 'verdict'];
