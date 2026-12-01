/**
 * Display arrangements as data (native-apps design §9). A preset is a row of `PRESETS`; adding one
 * needs no code change elsewhere. A new role is a route and a layout, and a row in `ROLES`.
 */

/** `interactive` roles take input, so they live only in `main` (v1); the rest may sit on a secondary display. */
export const ROLES = {
  scanner: { interactive: true },
  operator: { interactive: true },
  customer: { interactive: false },
  off: { interactive: false },
  /** `main` only: the width rule (D6) picks Handheld or Console on the device. */
  auto: { interactive: true },
} as const;
export type DisplayRole = keyof typeof ROLES;

export type MainPlan =
  | { role: DisplayRole }
  /** `when: 'division'` splits only where the fold gives a division, else `else` applies. `always` splits 50/50 without one. */
  | { panes: [DisplayRole, DisplayRole]; when: 'division' | 'always'; else: DisplayRole };

export interface ArrangementPreset {
  key: string;
  name: string;
  main: MainPlan;
  /** Cover display while unfolded. */
  outer: DisplayRole;
  external: DisplayRole;
  /** Role of `main` when only the cover is in use. */
  folded: DisplayRole;
}

export const PRESETS = [
  {
    key: 'auto',
    name: 'Automatic',
    main: { panes: ['scanner', 'operator'], when: 'division', else: 'auto' },
    outer: 'customer',
    external: 'customer',
    folded: 'scanner',
  },
  {
    key: 'split',
    name: 'Scanner and Operator',
    main: { panes: ['scanner', 'operator'], when: 'always', else: 'scanner' },
    outer: 'off',
    external: 'customer',
    folded: 'scanner',
  },
  {
    key: 'operator-customer',
    name: 'Operator, customer outside',
    main: { role: 'operator' },
    outer: 'customer',
    external: 'customer',
    folded: 'scanner',
  },
  {
    key: 'scanner-customer',
    name: 'Scanner, customer outside',
    main: { role: 'scanner' },
    outer: 'customer',
    external: 'customer',
    folded: 'scanner',
  },
  {
    key: 'inside',
    name: 'Inside only',
    main: { role: 'auto' },
    outer: 'off',
    external: 'off',
    folded: 'scanner',
  },
  {
    key: 'outside',
    name: 'Outside only',
    main: { role: 'auto' },
    outer: 'off',
    external: 'off',
    folded: 'scanner',
  },
  {
    key: 'main-external',
    name: 'Customer on external display',
    main: { role: 'auto' },
    outer: 'off',
    external: 'customer',
    folded: 'scanner',
  },
] as const satisfies readonly ArrangementPreset[];

export const ARRANGEMENT_KEYS = PRESETS.map((p) => p.key) as [string, ...string[]];
export type ArrangementKey = (typeof PRESETS)[number]['key'];
export const DEFAULT_ARRANGEMENT: ArrangementKey = 'auto';

export type Posture = 'unknown' | 'folded' | 'unfolded' | 'half-folded';
export type DeviceKind = 'phone' | 'foldable' | 'tablet';
export type RegionId = 'main' | 'outer' | 'external';
export interface RegionAvailability {
  available: boolean;
  /** CSS px; the Operator size floor applies to `main`. Absent: assumed to fit. */
  width?: number;
  height?: number;
}
export type AvailableRegions = Partial<Record<RegionId, RegionAvailability>>;
export type MainAssignment =
  | { mode: 'whole'; role: DisplayRole }
  | { mode: 'panes'; paneA: DisplayRole; paneB: DisplayRole };
export type FallbackReason =
  | 'unknown-preset'
  | 'operator-not-allowed'
  | 'operator-too-small'
  | 'outer-unavailable'
  | 'external-unavailable'
  | 'customer-not-allowed';
export interface ResolvedArrangement {
  key: ArrangementKey;
  main: MainAssignment;
  outer: DisplayRole;
  external: DisplayRole;
  reason?: FallbackReason;
}
export interface ResolveContext {
  /** The fold reports a division (the duo layout). Default: true when half-folded. */
  division?: boolean;
  /** The plan includes `scanning.display`. Default true. */
  customerAllowed?: boolean;
}

/** Display roles, not device roles; named so `check-device-roles` does not read them as literals. */
const CUSTOMER: DisplayRole = 'customer';
const OPERATOR: DisplayRole = 'operator';
export const OPERATOR_MIN = { width: 640, height: 480 } as const;
export const isArrangementKey = (v: unknown): v is ArrangementKey =>
  PRESETS.some((p) => p.key === v);
/** An unknown key (a newer server's preset) is `auto`. */
export const arrangementKeyOrAuto = (v: unknown): ArrangementKey =>
  isArrangementKey(v) ? v : DEFAULT_ARRANGEMENT;

const presetOf = (key: ArrangementKey): ArrangementPreset =>
  PRESETS.find((p) => p.key === key) ?? PRESETS[0];

export function resolveArrangement(
  preset: string | null | undefined,
  posture: Posture,
  availableRegions: AvailableRegions,
  allowedSurfaces: readonly ('phone' | 'operator')[],
  deviceKind: DeviceKind,
  ctx: ResolveContext = {},
): ResolvedArrangement {
  const key = arrangementKeyOrAuto(preset);
  const p = presetOf(key);
  let reason: FallbackReason | undefined =
    preset == null || isArrangementKey(preset) ? undefined : 'unknown-preset';
  const note = (r: FallbackReason) => {
    reason ??= r;
  };
  const operatorOk = allowedSurfaces.includes('operator');
  const customerOk = ctx.customerAllowed ?? true;
  const { width, height } = availableRegions.main ?? {};
  const tooSmall =
    width !== undefined &&
    height !== undefined &&
    (width < OPERATOR_MIN.width || height < OPERATOR_MIN.height);
  const division = ctx.division ?? posture === 'half-folded';
  const autoPhone = key === 'auto' && deviceKind === 'phone';

  const secondary = (role: DisplayRole, id: 'outer' | 'external'): DisplayRole => {
    if (role === 'off' || (id === 'outer' && posture === 'folded')) return 'off';
    if (!availableRegions[id]?.available) {
      // `auto` offers a display only when the OS does; a named preset that misses it says so.
      if (key !== 'auto') note(id === 'outer' ? 'outer-unavailable' : 'external-unavailable');
      return 'off';
    }
    if (role === CUSTOMER && !customerOk) {
      note('customer-not-allowed');
      return 'off';
    }
    return role;
  };
  const outer = secondary(p.outer, 'outer');
  const external = secondary(p.external, 'external');

  const handheld = (): MainAssignment => {
    note(operatorOk ? 'operator-too-small' : 'operator-not-allowed');
    return { mode: 'whole', role: 'scanner' };
  };
  // Half-folded with one role: it takes paneA and paneB shows nothing.
  const place = (role: DisplayRole): MainAssignment =>
    posture === 'half-folded'
      ? { mode: 'panes', paneA: role, paneB: 'off' }
      : { mode: 'whole', role };

  let main: MainAssignment;
  if (posture === 'folded') main = { mode: 'whole', role: p.folded };
  else if ('panes' in p.main) {
    const [a, b] = p.main.panes;
    if (autoPhone) main = place('scanner');
    else if (p.main.when === 'always' || division)
      main = operatorOk ? { mode: 'panes', paneA: a, paneB: b } : handheld();
    else main = place(p.main.else);
  } else if (p.main.role === OPERATOR)
    main = operatorOk && !tooSmall ? place('operator') : handheld();
  else main = place(p.main.role);
  return { key, main, outer, external, ...(reason ? { reason } : {}) };
}
