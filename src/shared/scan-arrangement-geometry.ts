/** Hinge geometry and the Console's live floor test (native-apps design §9). Pure; shared by the resolver and the page. */
import { type DisplayRole, ROLES, type RoleSpec, type Size } from './scan-arrangements.ts';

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
export const fits = (box: Size, min: { width: number; height: number }) =>
  box.width !== undefined &&
  box.height !== undefined &&
  box.width >= min.width &&
  box.height >= min.height;

export const paneBoxesOf = (main: Size, geometry: Division | null): [Size, Size] => {
  const { width, height } = main;
  if (!geometry || width === undefined || height === undefined) return [{}, {}];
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
/** The whole of `main` less the hinge gap. */
export const spanBoxOf = (main: Size, geometry: Division | null): Size => {
  const { width, height } = main;
  const gap = geometry?.gap ?? 0;
  if (width === undefined || height === undefined) return {};
  return geometry?.axis === 'x' ? { width: width - gap, height } : { width, height: height - gap };
};

export interface ConsoleRegionContext {
  division?: Division | null;
  /** The plan includes `scanning.desk`. Default true. */
  operatorAllowed?: boolean;
  /** Default `ROLES`. */
  roles?: Readonly<Record<DisplayRole, RoleSpec>>;
  /** The pane tried first on a hinge. Default `A`. */
  prefer?: 'A' | 'B';
}
/** What the Console's region holds right now: the live form of the resolver's floor test, for the page to call on every resize. `pane` says where it goes: `whole`, one pane of a hinge (`prefer` picks which when both hold it), or `span` only if the role flag allows it. */
export function resolveConsoleRegion(
  box: Size,
  ctx: ConsoleRegionContext = {},
): {
  role: 'operator' | 'scanner';
  pane?: 'whole' | 'A' | 'B' | 'span';
  reason?: 'operator-not-allowed' | 'operator-too-small';
} {
  const spec: RoleSpec = (ctx.roles ?? ROLES).operator;
  if (!(ctx.operatorAllowed ?? true)) return { role: 'scanner', reason: 'operator-not-allowed' };
  const min = spec.min as { width: number; height: number };
  const geometry = ctx.division ?? null;
  if (!geometry) {
    return fits(box, min)
      ? { role: 'operator', pane: 'whole' }
      : { role: 'scanner', reason: 'operator-too-small' };
  }
  const [a, b] = paneBoxesOf(box, geometry);
  const order = ctx.prefer === 'B' ? (['B', 'A'] as const) : (['A', 'B'] as const);
  for (const pane of order) if (fits(pane === 'A' ? a : b, min)) return { role: 'operator', pane };
  if (spec.spansHinge !== false && fits(spanBoxOf(box, geometry), min))
    return { role: 'operator', pane: 'span' };
  return { role: 'scanner', reason: 'operator-too-small' };
}
