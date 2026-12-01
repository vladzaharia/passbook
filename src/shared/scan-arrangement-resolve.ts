/** The arrangement resolver (native-apps design §9). Pure; it reads `PRESETS` and `ROLES` and names neither. */
import {
  ALIASES,
  type ArrangementPreset,
  DEFAULT_ARRANGEMENT,
  type DeviceKind,
  type DisplayRole,
  PRESETS,
  type RegionPlan,
  type RegionReason,
  ROLES,
  type RoleSpec,
  type RoleWith,
  type SecondaryRole,
  type Size,
} from './scan-arrangements.ts';

export type Posture = 'unknown' | 'folded' | 'unfolded' | 'half-folded';
export type RegionId = 'main' | 'outer' | 'external';
type SecondaryId = Exclude<RegionId, 'main'>;
export interface RegionAvailability extends Size {
  available: boolean;
  /** Why not; `needsCamera` keeps the region pending instead of off. */
  reason?: RegionReason;
}
/** CSS px sizes; an unknown `main` size fails every floor, an unknown secondary size passes its own. */
export type AvailableRegions = Partial<Record<RegionId, RegionAvailability>>;
/** The hinge line across `main`, as the shell reports it (never guessed). `axis: 'x'` is a vertical hinge at `at` px from the left, `'y'` a horizontal one from the top; `gap` is its width. */
export interface Division {
  axis: 'x' | 'y';
  at: number;
  gap?: number;
}
/** `layout.division` of the device report: a rect in the same viewport CSS px as the `main` region's size. */
export interface DivisionRect {
  x: number;
  y: number;
  width: number;
  height: number;
}
/** The long side of the rect runs along the hinge; a zero width or height is a non-occluding fold (no gap); a 0x0 rect is no division. */
export const divisionFromLayout = ({ x, y, width, height }: DivisionRect): Division | null =>
  width <= 0 && height <= 0
    ? null
    : width <= height
      ? { axis: 'x', at: x, gap: width }
      : { axis: 'y', at: y, gap: height };
export type MainAssignment =
  | { mode: 'whole'; role: DisplayRole }
  /** Two roles side by side, or on either side of the hinge; the layout sets the proportions. */
  | { mode: 'panes'; paneA: DisplayRole; paneB: DisplayRole }
  /** One role across both panes of a hinged screen; the layout keeps content off `division`. */
  | { mode: 'span'; role: DisplayRole; division: Division };
export type FallbackReason =
  | 'unknown-preset'
  | `${RoleWith<'needs'>}-not-allowed`
  | `${RoleWith<'min'> & RoleWith<'fallback'>}-too-small`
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
  /** The hinge when the fold separates content (`divisionFromLayout`); null or absent means a seamless main. */
  division?: Division | null;
  /** The plan includes `scanning.display`. Default true. */
  customerAllowed?: boolean;
  /** Default `PRESETS`. */
  presets?: readonly ArrangementPreset[];
  /** Default `ALIASES`. */
  aliases?: Readonly<Record<string, string>>;
}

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
  const aliases = ctx.aliases ?? ALIASES;
  const wanted = preset != null && Object.hasOwn(aliases, preset) ? aliases[preset] : preset;
  const known = registry.find((p) => p.key === wanted);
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
  const geometry = ctx.division ?? null;
  const hinged = geometry !== null;
  const main: Size = availableRegions.main ?? {};

  // One gate for every placement: the role's grant, then its size floor in the box it lands in.
  const gate = (role: DisplayRole, box: Size, region: RegionId): DisplayRole => {
    const spec: RoleSpec = ROLES[role];
    const fallback = spec.fallback ?? 'off';
    if (spec.needs && !granted.has(spec.needs)) {
      note(region, `${role as RoleWith<'needs'>}-not-allowed`);
      return fallback;
    }
    if (spec.min && spec.fallback && !fits(box, spec.min)) {
      note(region, `${role as RoleWith<'min'> & RoleWith<'fallback'>}-too-small`);
      return fallback;
    }
    return role;
  };
  const paneBoxes = (): [Size, Size] => {
    if (!geometry) return [{}, {}];
    const { width, height } = main;
    if (width === undefined || height === undefined) return [{}, {}];
    const { axis, at, gap = 0 } = geometry;
    return axis === 'x'
      ? [
          { width: at, height },
          { width: width - at - gap, height },
        ]
      : [
          { width, height: at },
          { width, height: height - at - gap },
        ];
  };
  const panes = (a: DisplayRole, b: DisplayRole): MainAssignment => {
    if (hinged) {
      const [boxA, boxB] = paneBoxes();
      return { mode: 'panes', paneA: gate(a, boxA, 'main'), paneB: gate(b, boxB, 'main') };
    }
    // Seamless: each role must fit beside the other's minimum; proportions are the layout's job.
    const beside = (other: DisplayRole): Size => ({
      width:
        main.width === undefined
          ? undefined
          : main.width - ((ROLES[other] as RoleSpec).min?.width ?? 0),
      height: main.height,
    });
    return {
      mode: 'panes',
      paneA: gate(a, beside(b), 'main'),
      paneB: gate(b, beside(a), 'main'),
    };
  };
  // The whole of `main` less the hinge gap.
  const spanBox = (): Size => {
    const { width, height } = main;
    const gap = geometry?.gap ?? 0;
    if (width === undefined || height === undefined) return {};
    return geometry?.axis === 'x'
      ? { width: width - gap, height }
      : { width, height: height - gap };
  };
  // One role on the whole main: `whole` on a seamless main, else a span so the layout can keep off the hinge.
  const alone = (role: DisplayRole): MainAssignment =>
    geometry ? { mode: 'span', role, division: geometry } : { mode: 'whole', role };
  const place = (plan: {
    role: DisplayRole;
    span?: { min: { width: number; height: number } };
  }) => {
    const { role } = plan;
    if (!geometry) return { mode: 'whole', role: gate(role, main, 'main') } as const;
    const spec: RoleSpec = ROLES[role];
    const [boxA] = paneBoxes();
    const allowed = !spec.needs || granted.has(spec.needs);
    if (plan.span && allowed && !fits(boxA, plan.span.min) && fits(spanBox(), plan.span.min))
      return { mode: 'span', role, division: geometry } as const;
    // A single role is always a span across a hinge; it falls back if paneA is under its floor.
    return alone(gate(role, boxA, 'main'));
  };
  let assignment: MainAssignment;
  if (posture === 'folded') assignment = { mode: 'whole', role: gate(p.folded, main, 'main') };
  else if (p.handheldKinds?.includes(deviceKind)) assignment = alone('scanner');
  else if ('panes' in p.main && (p.main.when === 'always' || hinged)) {
    const a = panes(p.main.panes[0], p.main.panes[1]);
    // Both panes fell back to one role: it takes the whole main, with no empty pane.
    assignment =
      a.mode === 'panes' && a.paneA === a.paneB && a.paneA !== 'off' ? alone(a.paneA) : a;
  } else assignment = place('panes' in p.main ? { role: p.main.else } : p.main);

  const secondary = (id: SecondaryId, plan: RegionPlan): ResolvedRegion => {
    const spec: RoleSpec = ROLES[plan.role];
    if (plan.role === 'off' || spec.interactive || (id === 'outer' && posture === 'folded'))
      return OFF_REGION;
    const region = availableRegions[id];
    const pending = !region?.available && region?.reason === 'needsCamera';
    if (!region?.available && !pending) {
      if (plan.required) note(id, `${id}-unavailable`);
      return OFF_REGION;
    }
    if (spec.needs && !granted.has(spec.needs)) {
      note(id, `${plan.role as RoleWith<'needs'>}-not-allowed`);
      return OFF_REGION;
    }
    if (
      region &&
      region.width !== undefined &&
      region.height !== undefined &&
      spec.min &&
      !fits(region, spec.min)
    ) {
      note(id, `${plan.role as RoleWith<'min'> & RoleWith<'fallback'>}-too-small`);
      return OFF_REGION;
    }
    if (pending) note(id, `${id}-needs-camera`);
    return { role: plan.role, state: pending ? 'pending' : 'active' };
  };
  return {
    key: p.key,
    main: assignment,
    outer: secondary('outer', p.outer),
    external: secondary('external', p.external),
    reasons,
  };
}
