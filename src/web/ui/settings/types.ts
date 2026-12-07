// The settings kit's view types. They mirror DESIGN.md §2.2 and stand in for C1's
// `src/shared/contracts/scan-settings-view.ts` until it is on main; swap the imports then.

/** A level a group can be written at. */
export type Level = 'org' | 'session' | 'device' | 'template';
/** Where a group's effective value comes from. */
export type Source = Level | 'default' | 'preset' | 'setup';
export type ScreenKind = 'scanner' | 'operator' | 'customer' | 'kiosk';

/** One server-computed line: "Effective: QR, LiveCode · org ∩ session". The kit never merges. */
export interface EffectiveLine {
  /** "Exit", "Accepted codes". */
  label?: string;
  value: string;
  /** The source or sources that produced it: "org ∩ session", "Session". */
  via?: string;
}

export interface GroupView {
  key: string;
  source: Source;
  /** What the parent level resolves to, as the server read it. */
  parentSource?: Source;
  levels: readonly Level[];
  /** A plan gate: the group stays visible as "Included from <plan>" when not included. */
  gate?: { plan: string; included: boolean };
  /** `platform`: never shown. `capability`: listed in the footer line. */
  hidden?: 'capability' | 'platform';
  effective?: readonly EffectiveLine[];
  /** A server fallback: the value shown is not the one stored. */
  warning?: string;
  /** A template-owned field: read-only, with the template's name. */
  templateName?: string;
  /** Marks a security group. Never presetable, never in an apply diff. */
  security?: boolean;
  presetable?: boolean;
}

export interface SettingsView {
  kind: ScreenKind;
  /** The level this sheet edits. */
  level: Level;
  revision: number;
  preset?: {
    id: string;
    source: Source;
    /** Diffed against the preset by the server, never stored. */
    edited: boolean;
    auto?: { resolved: string; viewport: string; orientation: string };
  };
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
