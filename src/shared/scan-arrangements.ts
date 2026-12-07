/**
 * Display arrangements as data (native-apps design §9). A preset is a row of `PRESETS`, a role is a row of
 * `ROLES`; the resolver reads both and names neither, so adding one needs no code change here.
 */

import { CONSOLE_MIN_HEIGHT, CONSOLE_MIN_WIDTH } from './scan-surfaces.ts';

export interface Size {
  width?: number;
  height?: number;
}
export interface RoleSpec {
  /** Takes input, so it lives only in `main` (v1). */
  interactive: boolean;
  /** Needs this grant: an `allowedSurfaces` entry (the plan's `scanning.desk`) or `display` (`scanning.display`). */
  needs?: 'operator' | 'display';
  /** Smallest box the role works in. A role with a `fallback` is refused below it; any role's `min` sizes a side-by-side split. */
  min?: { width: number; height: number };
  /** What the box shows when the role is refused. */
  fallback?: 'scanner' | 'off';
  /** May one box span both panes of a hinged main. Absent is true; false tests each pane on its own, so a preset's `span` data is inert for the role. */
  spansHinge?: boolean;
  /** The concrete role this one is where `main` has room: its floor, grant and fallback are that role's. */
  becomes?: 'scanner' | 'operator';
}

export const ROLES = {
  scanner: { interactive: true, min: { width: 320, height: 480 }, spansHinge: true },
  operator: {
    interactive: true,
    needs: 'operator',
    min: { width: CONSOLE_MIN_WIDTH, height: CONSOLE_MIN_HEIGHT },
    fallback: 'scanner',
    /** The Console is not hinge-aware: flip this to let `span` data take effect. */
    spansHinge: false,
  },
  customer: {
    interactive: false,
    needs: 'display',
    min: { width: 320, height: 480 },
    fallback: 'off',
  },
  off: { interactive: false },
  /** `main` only: the width rule (D6) picks Handheld or Console on the device. */
  auto: { interactive: true, spansHinge: false, becomes: 'operator' },
} as const satisfies Record<string, RoleSpec>;
export type DisplayRole = keyof typeof ROLES;
/** Roles a secondary display takes: those without input. */
export type SecondaryRole = {
  [R in DisplayRole]: (typeof ROLES)[R]['interactive'] extends false ? R : never;
}[DisplayRole];
export type RoleWith<K extends string> = {
  [R in DisplayRole]: (typeof ROLES)[R] extends Record<K, unknown> ? R : never;
}[DisplayRole];

export const DEVICE_KINDS = ['phone', 'foldable', 'tablet'] as const;
export type DeviceKind = (typeof DEVICE_KINDS)[number];
export const REGION_REASONS = ['needsCamera', 'notOffered', 'unplugged'] as const;
export type RegionReason = (typeof REGION_REASONS)[number];

export type MainPlan =
  /** `span`: on a hinged screen where the role may span (`spansHinge`) and the first pane is under `span.min` but the whole screen less the hinge gap meets it, the role spans both panes. */
  | { role: DisplayRole; span?: { min: { width: number; height: number } } }
  /** `when: 'division'` splits only where the fold gives a division, else `else` applies. `always` splits 50/50 without one. */
  | { panes: [DisplayRole, DisplayRole]; when: 'division' | 'always'; else: DisplayRole };
export interface RegionPlan {
  role: SecondaryRole;
  /** Report `<region>-unavailable` when the display is missing. Optional regions are silent. */
  required?: boolean;
}
export interface ArrangementPreset {
  key: string;
  main: MainPlan;
  /** Cover display while unfolded. */
  outer: RegionPlan;
  external: RegionPlan;
  /** Role of `main` when only the cover is in use. */
  folded: DisplayRole;
  /** Device kinds whose `main` is always the Scanner. */
  handheldKinds?: readonly DeviceKind[];
}

const OPERATOR_SPAN = { min: ROLES.operator.min } as const;
const OFF: RegionPlan = { role: 'off' };
const OPTIONAL_CUSTOMER: RegionPlan = { role: 'customer' };
const REQUIRED_CUSTOMER: RegionPlan = { role: 'customer', required: true };

export const PRESETS = [
  {
    key: 'auto',
    main: { panes: ['scanner', 'operator'], when: 'division', else: 'auto' },
    outer: OPTIONAL_CUSTOMER,
    external: OPTIONAL_CUSTOMER,
    folded: 'scanner',
    handheldKinds: ['phone'],
  },
  {
    key: 'split',
    main: { panes: ['scanner', 'operator'], when: 'always', else: 'scanner' },
    outer: OFF,
    external: OPTIONAL_CUSTOMER,
    folded: 'scanner',
  },
  {
    key: 'operator-customer',
    main: { role: 'operator', span: OPERATOR_SPAN },
    outer: REQUIRED_CUSTOMER,
    external: OPTIONAL_CUSTOMER,
    folded: 'scanner',
  },
  {
    key: 'scanner-customer',
    main: { role: 'scanner' },
    outer: REQUIRED_CUSTOMER,
    external: OPTIONAL_CUSTOMER,
    folded: 'scanner',
  },
  {
    // `inside` and `outside` are one row in §9.2 and differ in where the shell starts the app; only `inside` spans a hinged main.
    key: 'inside',
    main: { role: 'auto', span: OPERATOR_SPAN },
    outer: OFF,
    external: OFF,
    folded: 'scanner',
  },
  {
    key: 'outside',
    main: { role: 'auto' },
    outer: OFF,
    external: OFF,
    folded: 'scanner',
  },
  {
    key: 'main-external',
    main: { role: 'auto' },
    outer: OFF,
    external: REQUIRED_CUSTOMER,
    folded: 'scanner',
  },
  {
    key: 'operator-external',
    main: { role: 'operator', span: OPERATOR_SPAN },
    outer: OFF,
    external: REQUIRED_CUSTOMER,
    folded: 'scanner',
  },
  {
    key: 'scanner-external',
    main: { role: 'scanner' },
    outer: OFF,
    external: REQUIRED_CUSTOMER,
    folded: 'scanner',
  },
] as const satisfies readonly ArrangementPreset[];

export const ARRANGEMENT_KEYS = PRESETS.map((p) => p.key) as [ArrangementKey, ...ArrangementKey[]];
export type ArrangementKey = (typeof PRESETS)[number]['key'];
export const DEFAULT_ARRANGEMENT: ArrangementKey = 'auto';

/** Retired preset keys and what they became. Writes accept them; reads resolve them. Empty today. */
export const ALIASES: Readonly<Record<string, ArrangementKey>> = {};

export const isArrangementKey = (v: unknown): v is ArrangementKey =>
  PRESETS.some((p) => p.key === v);
/** A key a write may carry: a live preset or a retired alias. */
export const acceptsArrangementKey = (
  v: unknown,
  aliases: Readonly<Record<string, string>> = ALIASES,
) => isArrangementKey(v) || (typeof v === 'string' && Object.hasOwn(aliases, v));
/** An unknown key (a newer server's preset) is `auto`. */
export const arrangementKeyOrAuto = (v: unknown): ArrangementKey =>
  isArrangementKey(v) ? v : DEFAULT_ARRANGEMENT;

export type ArrangementSource = 'device' | 'admin' | 'setup' | 'auto';
/** §9.3 precedence: device, then admin, then the setup default, then `auto`. An unknown key falls through to the next level. */
export function pickArrangement(
  levels: { device?: unknown; admin?: unknown; setup?: unknown },
  aliases: Readonly<Record<string, string>> = ALIASES,
): { key: string; source: ArrangementSource } {
  for (const source of ['device', 'admin', 'setup'] as const) {
    const v = levels[source];
    if (typeof v === 'string' && acceptsArrangementKey(v, aliases))
      return { key: Object.hasOwn(aliases, v) ? (aliases[v] as string) : v, source };
  }
  return { key: DEFAULT_ARRANGEMENT, source: 'auto' };
}
