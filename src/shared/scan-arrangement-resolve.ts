/** The arrangement resolver (native-apps design §9). Pure; it reads `PRESETS` and `ROLES` and names neither. */

import { type Division, fits, paneBoxesOf, spanBoxOf } from './scan-arrangement-geometry.ts';
import {
  ALIASES,
  type ArrangementKey,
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

export {
  type Division,
  type DivisionRect,
  divisionFromLayout,
  resolveConsoleRegion,
} from './scan-arrangement-geometry.ts';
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
  | `${SecondaryId}-needs-camera`
  /** A seamless preset whose pair does not fit the main falls back to one role. */
  | `${ArrangementKey}-too-small`;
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
  /** Default `ROLES`. */
  roles?: Readonly<Record<DisplayRole, RoleSpec>>;
}

const OFF_REGION: ResolvedRegion = { role: 'off', state: 'off' };
export function resolveArrangement(
  preset: string | null | undefined,
  posture: Posture,
  availableRegions: AvailableRegions,
  allowedSurfaces: readonly string[],
  deviceKind: DeviceKind,
  ctx: ResolveContext = {},
): ResolvedArrangement {
  const roles: Readonly<Record<DisplayRole, RoleSpec>> = ctx.roles ?? ROLES;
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
    const spec: RoleSpec = roles[role];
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
  const paneBoxes = () => paneBoxesOf(main, geometry);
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
          : main.width - ((roles[other] as RoleSpec).min?.width ?? 0),
      height: main.height,
    });
    return {
      mode: 'panes',
      paneA: gate(a, beside(b), 'main'),
      paneB: gate(b, beside(a), 'main'),
    };
  };
  const spanBox = () => spanBoxOf(main, geometry);
  // One role on the whole main: `whole` on a seamless main, else a span so the layout can keep off the hinge.
  // A role that does not span a hinge takes a pane instead, wherever it comes from.
  const alone = (role: DisplayRole): MainAssignment =>
    !geometry
      ? { mode: 'whole', role }
      : roles[role].spansHinge === false
        ? placeInPane(role, 'off', 0)
        : { mode: 'span', role, division: geometry };
  // Hinged main, a role that must not span: the first pane (in `prefer` order) that holds its floor, with the
  // companion beside it where that pane holds the companion's; else the role's fallback spans.
  const placeInPane = (
    role: DisplayRole,
    companion: DisplayRole,
    prefer: 0 | 1,
  ): MainAssignment => {
    const target = roles[role].becomes ?? role;
    const spec: RoleSpec = roles[target];
    if (spec.needs && !granted.has(spec.needs)) {
      note('main', `${target as RoleWith<'needs'>}-not-allowed`);
      return alone(spec.fallback ?? 'off');
    }
    const boxes = paneBoxes();
    const friend: RoleSpec = roles[companion];
    const friendOk = (box: Size) =>
      companion !== 'off' &&
      (!friend.needs || granted.has(friend.needs)) &&
      (!friend.min || fits(box, friend.min));
    for (const i of prefer === 0 ? [0, 1] : [1, 0]) {
      if (spec.min && !fits(boxes[i] as Size, spec.min)) continue;
      const other = friendOk(boxes[1 - i] as Size) ? companion : 'off';
      return i === 0
        ? { mode: 'panes', paneA: target, paneB: other }
        : { mode: 'panes', paneA: other, paneB: target };
    }
    note('main', `${target as RoleWith<'min'> & RoleWith<'fallback'>}-too-small`);
    return alone(spec.fallback ?? 'off');
  };
  const place = (plan: {
    role: DisplayRole;
    span?: { min: { width: number; height: number } };
  }): MainAssignment => {
    const { role } = plan;
    if (!geometry) return { mode: 'whole', role: gate(role, main, 'main') };
    if (roles[role].spansHinge === false) return placeInPane(role, 'off', 0);
    const spec: RoleSpec = roles[role];
    const [boxA] = paneBoxes();
    const allowed = !spec.needs || granted.has(spec.needs);
    if (plan.span && allowed && !fits(boxA, plan.span.min) && fits(spanBox(), plan.span.min))
      return { mode: 'span', role, division: geometry };
    // A single role is always a span across a hinge; it falls back if paneA is under its floor.
    return alone(gate(role, boxA, 'main'));
  };
  let assignment: MainAssignment;
  if (posture === 'folded') assignment = { mode: 'whole', role: gate(p.folded, main, 'main') };
  else if (p.handheldKinds?.includes(deviceKind)) assignment = alone('scanner');
  else if ('panes' in p.main && (p.main.when === 'always' || hinged)) {
    const [first, second] = p.main.panes;
    // On a hinge a role that must not span takes the pane that holds it; the other role sits beside it.
    const fixed = hinged
      ? ([first, second] as const).findIndex((r) => roles[r].spansHinge === false)
      : -1;
    const before = reasons.main;
    const a: MainAssignment =
      fixed >= 0
        ? placeInPane(
            fixed === 0 ? first : second,
            fixed === 0 ? second : first,
            fixed === 0 ? 0 : 1,
          )
        : panes(first, second);
    // Both panes fell back to one role: it takes the whole main, with no empty pane.
    const collapsed = a.mode === 'panes' && a.paneA === a.paneB && a.paneA !== 'off';
    // Seamless and the pair did not fit: the one role the whole main still suits, else what both fell back to.
    const wide = p.main.panes.find((r) => {
      const spec: RoleSpec = roles[r];
      return (
        spec.min &&
        spec.fallback &&
        (!spec.needs || granted.has(spec.needs)) &&
        fits(main, spec.min)
      );
    });
    if (collapsed && !hinged && wide) {
      // The preset itself did not fit; the role that does is not "too small".
      if (before) reasons.main = before;
      else delete reasons.main;
      note('main', `${p.key as ArrangementKey}-too-small`);
      assignment = { mode: 'whole', role: wide };
    } else assignment = collapsed ? alone((a as { paneA: DisplayRole }).paneA) : a;
  } else assignment = place('panes' in p.main ? { role: p.main.else } : p.main);

  const secondary = (id: SecondaryId, plan: RegionPlan): ResolvedRegion => {
    const spec: RoleSpec = roles[plan.role];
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
