/**
 * Display arrangements as data (native-apps design §9). A preset is a row of `PRESETS`, a role is a row of
 * `ROLES`; the resolver reads both and names neither, so adding one needs no code change here.
 */

export interface Size {
  width?: number;
  height?: number;
}
interface RoleSpec {
  /** Takes input, so it lives only in `main` (v1). */
  interactive: boolean;
  /** Needs this grant: an `allowedSurfaces` entry (the plan's `scanning.desk`) or `display` (`scanning.display`). */
  needs?: 'operator' | 'display';
  /** Smallest box the role works in. */
  min?: { width: number; height: number };
  /** What the box shows when the role is refused. */
  fallback?: 'scanner' | 'off';
}

export const ROLES = {
  scanner: { interactive: true },
  operator: {
    interactive: true,
    needs: 'operator',
    min: { width: 640, height: 480 },
    fallback: 'scanner',
  },
  customer: { interactive: false, needs: 'display', fallback: 'off' },
  off: { interactive: false },
  /** `main` only: the width rule (D6) picks Handheld or Console on the device. */
  auto: { interactive: true },
} as const satisfies Record<string, RoleSpec>;
export type DisplayRole = keyof typeof ROLES;
/** Roles a secondary display takes: those without input. */
export type SecondaryRole = {
  [R in DisplayRole]: (typeof ROLES)[R]['interactive'] extends false ? R : never;
}[DisplayRole];
type RoleWith<K extends string> = {
  [R in DisplayRole]: (typeof ROLES)[R] extends Record<K, unknown> ? R : never;
}[DisplayRole];

export const DEVICE_KINDS = ['phone', 'foldable', 'tablet'] as const;
export type DeviceKind = (typeof DEVICE_KINDS)[number];
export const REGION_REASONS = ['needsCamera', 'notOffered', 'unplugged'] as const;
export type RegionReason = (typeof REGION_REASONS)[number];

export type MainPlan =
  | { role: DisplayRole }
  /** `when: 'division'` splits only where the fold gives a division, else `else` applies. `always` splits 50/50 without one. */
  | { panes: [DisplayRole, DisplayRole]; when: 'division' | 'always'; else: DisplayRole };
export interface RegionPlan {
  role: SecondaryRole;
  /** Report `<region>-unavailable` when the display is missing. Optional regions are silent. */
  required?: boolean;
}
export interface ArrangementPreset {
  key: string;
  name: string;
  main: MainPlan;
  /** Cover display while unfolded. */
  outer: RegionPlan;
  external: RegionPlan;
  /** Role of `main` when only the cover is in use. */
  folded: DisplayRole;
  /** Device kinds whose `main` is always the Scanner. */
  handheldKinds?: readonly DeviceKind[];
}

const OFF: RegionPlan = { role: 'off' };
const OPTIONAL_CUSTOMER: RegionPlan = { role: 'customer' };
const REQUIRED_CUSTOMER: RegionPlan = { role: 'customer', required: true };

export const PRESETS = [
  {
    key: 'auto',
    name: 'Automatic',
    main: { panes: ['scanner', 'operator'], when: 'division', else: 'auto' },
    outer: OPTIONAL_CUSTOMER,
    external: OPTIONAL_CUSTOMER,
    folded: 'scanner',
    handheldKinds: ['phone'],
  },
  {
    key: 'split',
    name: 'Scanner and Operator',
    main: { panes: ['scanner', 'operator'], when: 'always', else: 'scanner' },
    outer: OFF,
    external: OPTIONAL_CUSTOMER,
    folded: 'scanner',
  },
  {
    key: 'operator-customer',
    name: 'Operator, customer outside',
    main: { role: 'operator' },
    outer: REQUIRED_CUSTOMER,
    external: OPTIONAL_CUSTOMER,
    folded: 'scanner',
  },
  {
    key: 'scanner-customer',
    name: 'Scanner, customer outside',
    main: { role: 'scanner' },
    outer: REQUIRED_CUSTOMER,
    external: OPTIONAL_CUSTOMER,
    folded: 'scanner',
  },
  {
    // `inside` and `outside` are one row in §9.2; they differ only in where the shell starts the app.
    key: 'inside',
    name: 'Inside only',
    main: { role: 'auto' },
    outer: OFF,
    external: OFF,
    folded: 'scanner',
  },
  {
    key: 'outside',
    name: 'Outside only',
    main: { role: 'auto' },
    outer: OFF,
    external: OFF,
    folded: 'scanner',
  },
  {
    key: 'main-external',
    name: 'Customer on external display',
    main: { role: 'auto' },
    outer: OFF,
    external: REQUIRED_CUSTOMER,
    folded: 'scanner',
  },
] as const satisfies readonly ArrangementPreset[];

export const ARRANGEMENT_KEYS = PRESETS.map((p) => p.key) as [ArrangementKey, ...ArrangementKey[]];
export type ArrangementKey = (typeof PRESETS)[number]['key'];
export const DEFAULT_ARRANGEMENT: ArrangementKey = 'auto';

export type Posture = 'unknown' | 'folded' | 'unfolded' | 'half-folded';
export type RegionId = 'main' | 'outer' | 'external';
type SecondaryId = Exclude<RegionId, 'main'>;
export interface RegionAvailability extends Size {
  available: boolean;
  /** Why not; `needsCamera` keeps the region pending instead of off. */
  reason?: RegionReason;
}
/** CSS px sizes; an unknown `main` size means the Operator floor is not met. */
export type AvailableRegions = Partial<Record<RegionId, RegionAvailability>>;
export type MainAssignment =
  | { mode: 'whole'; role: DisplayRole }
  | { mode: 'panes'; paneA: DisplayRole; paneB: DisplayRole };
export type FallbackReason =
  | 'unknown-preset'
  | `${RoleWith<'needs'>}-not-allowed`
  | `${RoleWith<'min'>}-too-small`
  | `${SecondaryId}-unavailable`
  | `${SecondaryId}-needs-camera`;
/** `pending`: the OS offers the display only once the shell starts the camera; the renderer shows the tile and the shell re-reports. */
export interface ResolvedRegion {
  role: SecondaryRole;
  state: 'active' | 'pending' | 'off';
}
export interface ResolvedArrangement {
  key: string;
  main: MainAssignment;
  outer: ResolvedRegion;
  external: ResolvedRegion;
  /** Every refusal, per region; `preset` holds `unknown-preset`. */
  reasons: Partial<Record<RegionId | 'preset', FallbackReason[]>>;
}
export interface ResolveContext {
  /** The fold separates content (the duo layout). Default: true when half-folded. */
  division?: boolean;
  /** The plan includes `scanning.display`. Default true. */
  customerAllowed?: boolean;
  /** Default `PRESETS`. */
  presets?: readonly ArrangementPreset[];
}

export const isArrangementKey = (v: unknown): v is ArrangementKey =>
  PRESETS.some((p) => p.key === v);
/** An unknown key (a newer server's preset) is `auto`. */
export const arrangementKeyOrAuto = (v: unknown): ArrangementKey =>
  isArrangementKey(v) ? v : DEFAULT_ARRANGEMENT;

const OFF_REGION: ResolvedRegion = { role: 'off', state: 'off' };
const fits = (box: Size, min: { width: number; height: number }) =>
  box.width !== undefined &&
  box.height !== undefined &&
  box.width >= min.width &&
  box.height >= min.height;

export function resolveArrangement(
  preset: string | null | undefined,
  posture: Posture,
  availableRegions: AvailableRegions,
  allowedSurfaces: readonly string[],
  deviceKind: DeviceKind,
  ctx: ResolveContext = {},
): ResolvedArrangement {
  const registry = ctx.presets ?? PRESETS;
  const known = registry.find((p) => p.key === preset);
  const p: ArrangementPreset =
    known ??
    registry.find((q) => q.key === DEFAULT_ARRANGEMENT) ??
    (registry[0] as ArrangementPreset);
  const reasons: ResolvedArrangement['reasons'] = {};
  const note = (region: RegionId | 'preset', r: FallbackReason) => {
    const list = reasons[region] ?? [];
    if (!list.includes(r)) reasons[region] = [...list, r];
  };
  if (preset != null && !known) note('preset', 'unknown-preset');

  const granted = new Set<string>(allowedSurfaces);
  if (ctx.customerAllowed ?? true) granted.add('display');
  const division = ctx.division ?? posture === 'half-folded';
  const main: Size = availableRegions.main ?? {};

  // One gate for every placement: the role's grant, then its size floor in the box it lands in.
  const gate = (role: DisplayRole, box: Size, region: RegionId): DisplayRole => {
    const spec: RoleSpec = ROLES[role];
    const fallback = spec.fallback ?? 'off';
    if (spec.needs && !granted.has(spec.needs)) {
      note(region, `${role as RoleWith<'needs'>}-not-allowed`);
      return fallback;
    }
    if (spec.min && !fits(box, spec.min)) {
      note(region, `${role as RoleWith<'min'>}-too-small`);
      return fallback;
    }
    return role;
  };
  // The fold halves the longer side.
  const halves = (): [Size, Size] => {
    const { width, height } = main;
    if (width === undefined || height === undefined) return [{}, {}];
    const half = width >= height ? { width: width / 2, height } : { width, height: height / 2 };
    return [half, half];
  };
  const panes = (a: DisplayRole, b: DisplayRole): MainAssignment => {
    const [boxA, boxB] = halves();
    return { mode: 'panes', paneA: gate(a, boxA, 'main'), paneB: gate(b, boxB, 'main') };
  };
  // One role: across the hinge nothing spans, so it takes paneA and paneB shows nothing.
  const place = (role: DisplayRole): MainAssignment =>
    division ? panes(role, 'off') : { mode: 'whole', role: gate(role, main, 'main') };

  let assignment: MainAssignment;
  if (posture === 'folded') assignment = { mode: 'whole', role: gate(p.folded, main, 'main') };
  else if (p.handheldKinds?.includes(deviceKind)) assignment = place('scanner');
  else if ('panes' in p.main) {
    if (p.main.when === 'always' || division) {
      const a = panes(p.main.panes[0], p.main.panes[1]);
      // Both panes fell back to the same role: one role takes the main.
      assignment =
        a.mode === 'panes' && a.paneA === a.paneB && a.paneA !== 'off' ? place(a.paneA) : a;
    } else assignment = place(p.main.else);
  } else assignment = place(p.main.role);

  const secondary = (id: SecondaryId, plan: RegionPlan): ResolvedRegion => {
    const spec: RoleSpec = ROLES[plan.role];
    if (plan.role === 'off' || spec.interactive || (id === 'outer' && posture === 'folded'))
      return OFF_REGION;
    if (spec.needs && !granted.has(spec.needs)) {
      note(id, `${plan.role as RoleWith<'needs'>}-not-allowed`);
      return OFF_REGION;
    }
    const region = availableRegions[id];
    if (region?.available) return { role: plan.role, state: 'active' };
    if (region?.reason === 'needsCamera') {
      note(id, `${id}-needs-camera`);
      return { role: plan.role, state: 'pending' };
    }
    if (plan.required) note(id, `${id}-unavailable`);
    return OFF_REGION;
  };
  return {
    key: p.key,
    main: assignment,
    outer: secondary('outer', p.outer),
    external: secondary('external', p.external),
    reasons,
  };
}
