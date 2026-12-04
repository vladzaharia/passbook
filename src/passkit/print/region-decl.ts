/** How a frame declares each of the six regions, and how an alias resolves (03 3.2). Fixed order, no clock. */
import { BLOCK_REGIONS, type BlockRegion } from './blocks/schema.ts';
import type { Placed } from './frames.ts';
import type { Frame } from './schema.ts';

export type Decl =
  | { kind: 'box'; placed: Placed }
  | { kind: 'alias'; to: BlockRegion }
  | { kind: 'none' }
  | { kind: 'omit' };

export interface Declared {
  /** The first declaration of each region, in the fixed region order. */
  byRegion: Map<BlockRegion, Decl>;
  /** Regions declared more than once, by slot and alias entry alike. */
  repeated: BlockRegion[];
}

export function declarationsOf(placed: readonly Placed[], frame: Pick<Frame, 'regions'>): Declared {
  const found = new Map<BlockRegion, Decl[]>();
  const add = (r: BlockRegion, d: Decl) => found.set(r, [...(found.get(r) ?? []), d]);
  for (const p of placed)
    if (p.slot.type === 'region') add(p.slot.region, { kind: 'box', placed: p });
  for (const r of BLOCK_REGIONS) {
    const v = frame.regions?.[r];
    if (v) add(r, v === 'none' || v === 'omit' ? { kind: v } : { kind: 'alias', to: v });
  }
  const byRegion = new Map<BlockRegion, Decl>();
  const repeated: BlockRegion[] = [];
  for (const r of BLOCK_REGIONS) {
    const [first, ...more] = found.get(r) ?? [];
    if (first) byRegion.set(r, first);
    if (more.length > 0) repeated.push(r);
  }
  return { byRegion, repeated };
}

export type Resolved =
  | { ok: true; region: BlockRegion; hops: number }
  | { ok: false; why: 'undeclared' | 'none' | 'omit' | 'cycle'; hops: number };

/** The region whose boxes `region` draws in, following aliases. */
export function resolveRegion(
  byRegion: ReadonlyMap<BlockRegion, Decl>,
  region: BlockRegion,
): Resolved {
  const seen = new Set<BlockRegion>();
  let at = region;
  for (let hops = 0; ; hops++) {
    if (seen.has(at)) return { ok: false, why: 'cycle', hops };
    seen.add(at);
    const d = byRegion.get(at);
    if (!d) return { ok: false, why: 'undeclared', hops };
    if (d.kind === 'box') return { ok: true, region: at, hops };
    if (d.kind === 'none' || d.kind === 'omit') return { ok: false, why: d.kind, hops };
    at = d.to;
  }
}

/** One word per region for comparing sizes: `box`, `alias:<to>` or `none`. */
export const fingerprint = (d: Decl | undefined): string =>
  !d ? 'missing' : d.kind === 'alias' ? `alias:${d.to}` : d.kind;

/** The regions this frame declares omitted, in region order. */
export const omittedRegions = (frame: Pick<Frame, 'regions'>): BlockRegion[] =>
  BLOCK_REGIONS.filter((r) => frame.regions?.[r] === 'omit');

/** The regions a frame draws in: a box of their own or an alias that ends in one; `none` and cycles left out. */
export function drawnRegions(placed: readonly Placed[], frame: Frame): Set<BlockRegion> {
  const { byRegion } = declarationsOf(placed, frame);
  return new Set(BLOCK_REGIONS.filter((r) => resolveRegion(byRegion, r).ok));
}
