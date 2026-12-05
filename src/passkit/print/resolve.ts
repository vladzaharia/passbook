/**
 * `extends`: a design inherits palette, options, mono, punch and formats from its base. Formats merge
 * per format, then per face; a frame's slots merge by id over the base's, and `drop` removes some.
 * A child that declares a region (a slot, an alias or none) replaces the base's declaration of it, of
 * any kind, and the base's baseline for it. A child that declares `baselineFrom` or `baseline` replaces
 * the base's `baselineFrom`; one that declares neither keeps it, minus the regions it redrew. Identity (id, aliases, name, fits, offers, defaultFor,
 * rank) is never inherited.
 */
import type { BlockRegion } from './blocks/schema.ts';
import type { FormatSpec, Frame, PrintDesign } from './schema.ts';
import { FORMATS } from './schema-base.ts';

export interface ResolveIssue {
  code: 'PRINT_EXTENDS' | 'PRINT_EXTENDS_CYCLE' | 'PRINT_DROP';
  at: string;
  detail: string;
}

function mergeFrame(
  child: Frame | undefined,
  base: Frame | undefined,
  at: string,
  issues: ResolveIssue[],
): Frame | undefined {
  if (!child) return base;
  const drop = new Set(child.drop ?? []);
  const own = child.slots ?? [];
  const known = new Set((base?.slots ?? []).map((s) => s.id));
  for (const id of drop)
    if (!known.has(id)) issues.push({ code: 'PRINT_DROP', at, detail: `drops unknown slot ${id}` });
  const byId = new Map(own.map((s) => [s.id, s]));
  const redeclared = new Set<string>([
    ...own.flatMap((s) => (s.type === 'region' ? [s.region] : [])),
    ...Object.keys(child.regions ?? {}),
  ]);
  // A region the child omits keeps the base's blocks: `omit` is not a redraw, so it never skips them.
  const rebuilt = new Set(
    [...redeclared].filter((r) => child.regions?.[r as BlockRegion] !== 'omit'),
  );
  const slots = [
    ...(base?.slots ?? [])
      .filter((s) => !drop.has(s.id))
      .filter((s) => byId.has(s.id) || s.type !== 'region' || !redeclared.has(s.region))
      .map((s) => byId.get(s.id) ?? s),
    ...own.filter((s) => !known.has(s.id)),
  ];
  const ownSlotRegions = new Set<string>(
    own.flatMap((s) => (s.type === 'region' ? [s.region] : [])),
  );
  const parts = child.parts ?? base?.parts;
  const punch = child.punch ?? base?.punch;
  const regions = Object.fromEntries(
    Object.entries({ ...base?.regions, ...child.regions }).filter(([r]) => !ownSlotRegions.has(r)),
  );
  // A child `baselineFrom` replaces the base's baseline whole; inline `baseline` replaces its `baselineFrom`.
  const replacesBase = child.baselineFrom !== undefined;
  const baseline = Object.fromEntries(
    Object.entries({ ...(replacesBase ? {} : base?.baseline), ...child.baseline }).filter(
      ([r]) => child.baseline?.[r as keyof typeof child.baseline] || !rebuilt.has(r),
    ),
  );
  const inherited = child.baseline === undefined ? base?.baselineFrom : undefined;
  const baselineFrom =
    child.baselineFrom ??
    (inherited && rebuilt.size > 0
      ? {
          ...inherited,
          skip: [...new Set([...(inherited.skip ?? []), ...rebuilt])] as BlockRegion[],
        }
      : inherited);
  const omitTo = { ...base?.omitTo, ...child.omitTo };
  return {
    slots,
    ...(Object.keys(omitTo).length > 0 ? { omitTo } : {}),
    ...(parts ? { parts } : {}),
    ...(baselineFrom ? { baselineFrom } : {}),
    ...(punch === undefined ? {} : { punch }),
    ...(Object.keys(regions).length > 0 ? { regions } : {}),
    ...(Object.keys(baseline).length > 0 ? { baseline } : {}),
  };
}

function mergeFormat(
  child: FormatSpec | undefined,
  base: FormatSpec | undefined,
  at: string,
  issues: ResolveIssue[],
): FormatSpec | undefined {
  if (!child && !base) return undefined;
  const out: FormatSpec = {};
  for (const face of ['front', 'back', 'solo'] as const) {
    const f = mergeFrame(child?.[face], base?.[face], `${at}.${face}`, issues);
    if (f) out[face] = f;
  }
  // a child that redraws `front` owns its sizes: the base's per-size frame would shadow it
  const baseSizes = child?.front ? undefined : base?.sizes;
  const sizes = new Set([...Object.keys(child?.sizes ?? {}), ...Object.keys(baseSizes ?? {})]);
  for (const size of [...sizes].sort()) {
    const key = size as keyof NonNullable<FormatSpec['sizes']>;
    const f = mergeFrame(child?.sizes?.[key], baseSizes?.[key], `${at}.sizes.${size}`, issues);
    if (f) out.sizes = { ...out.sizes, [key]: f };
  }
  const codeFace = child?.codeFace ?? base?.codeFace;
  if (codeFace) out.codeFace = codeFace;
  return out;
}

/** One design over its (already resolved) base. */
export function mergeDesign(
  child: PrintDesign,
  base: PrintDesign | undefined,
  issues: ResolveIssue[] = [],
): PrintDesign {
  const { extends: _base, ...own } = structuredClone(child);
  const parent = base ? structuredClone(base) : undefined;
  const formats: PrintDesign['formats'] = {};
  for (const format of FORMATS) {
    const f = mergeFormat(
      own.formats[format],
      parent?.formats[format],
      `${own.id}.${format}`,
      issues,
    );
    if (f) formats[format] = f;
  }
  const options = [...(parent?.options ?? [])];
  for (const o of own.options ?? []) {
    const i = options.findIndex((p) => p.id === o.id);
    if (i >= 0) options[i] = o;
    else options.push(o);
  }
  const palette =
    parent?.palette || own.palette ? { ...parent?.palette, ...own.palette } : undefined;
  const mono = own.mono ?? parent?.mono;
  const punch = own.punch ?? parent?.punch;
  return {
    ...own,
    ...(palette ? { palette } : {}),
    ...(options.length > 0 ? { options } : {}),
    ...(mono ? { mono } : {}),
    ...(punch === undefined ? {} : { punch }),
    formats,
  };
}

/** Every design with its `extends` chain applied; a missing base or a cycle is an issue. */
export function resolveDesigns(designs: readonly PrintDesign[]): {
  designs: PrintDesign[];
  issues: ResolveIssue[];
} {
  const byId = new Map(designs.map((d) => [d.id, d]));
  const done = new Map<string, PrintDesign>();
  const issues: ResolveIssue[] = [];
  const visit = (d: PrintDesign, trail: string[]): PrintDesign => {
    const cached = done.get(d.id);
    if (cached) return cached;
    let base: PrintDesign | undefined;
    if (d.extends) {
      const next = byId.get(d.extends);
      if (!next)
        issues.push({ code: 'PRINT_EXTENDS', at: d.id, detail: `extends unknown ${d.extends}` });
      else if (trail.includes(next.id))
        issues.push({
          code: 'PRINT_EXTENDS_CYCLE',
          at: d.id,
          detail: [...trail, d.id, next.id].join(' > '),
        });
      else base = visit(next, [...trail, d.id]);
    }
    const out = mergeDesign(d, base, issues);
    done.set(d.id, out);
    return out;
  };
  return { designs: designs.map((d) => visit(d, [])), issues };
}
