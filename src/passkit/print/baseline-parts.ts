/**
 * Baseline parts (03 3.7): a family's default block lists, referenced by a frame's `baselineFrom`
 * and resolved at gen time into the plain `baseline` the engine reads. Never imported at runtime.
 */

import { z } from 'zod';
import { blockTexts } from './blocks/kinds.ts';
import {
  allowedKinds,
  blockCap,
  MAX_PRINT_BLOCKS,
  REGION_CELLS,
  type RegionStock,
} from './blocks/regions.ts';
import {
  BLOCK_REGIONS,
  Block,
  type BlockRegion,
  BlockRegionName,
  MAX_KEEP,
} from './blocks/schema.ts';
import { textProblem } from './blocks/scope.ts';
import { omittedRegions } from './region-decl.ts';
import type { Frame, PrintDesign, PrintPart } from './schema.ts';
import { FORMATS, Id } from './schema-base.ts';

/** A family's default block lists, one per region (03 3.7): `parts/baseline-<family>.json`. Gen and tests only. */
export const BaselinePartSchema = z.strictObject({
  id: Id,
  regions: z.partialRecord(BlockRegionName, z.array(Block).min(1).max(8)),
  /** Default `omitTo` of a frame that declares the region `omit`: where its blocks draw at that size. Without one fit reports them `omitted`. */
  fallback: z.partialRecord(BlockRegionName, BlockRegionName).optional(),
});
export type BaselinePart = z.output<typeof BaselinePartSchema>;

const STOCKS = Object.keys(REGION_CELLS) as RegionStock[];
const OWN_BOX = new Set(['box', 'perf', 'optional']);

/** Why a part cannot serve as a baseline, one line each; empty when it can. */
export function checkBaselinePart(part: BaselinePart): string[] {
  const out: string[] = [];
  const ids = new Set<string>();
  let total = 0;
  let keep = 0;
  for (const region of BLOCK_REGIONS) {
    const list = part.regions[region] ?? [];
    // Stocks where the region may have boxes of its own: the part must fit the strictest of them.
    const stocks = STOCKS.filter((s) => OWN_BOX.has(REGION_CELLS[s][region]));
    if (list.length > 0 && stocks.length === 0) out.push(`${region} never has boxes of its own`);
    const cap = Math.min(...stocks.map((s) => blockCap(region, s)), 8);
    if (list.length > cap) out.push(`${region}: ${list.length} blocks, cap ${cap}`);
    for (const b of list) {
      total++;
      if (b.keep) keep++;
      if (ids.has(b.id)) out.push(`${region}: block id ${b.id} is used twice`);
      ids.add(b.id);
      const bad = stocks.find((s) => !allowedKinds(region, s).includes(b.kind));
      if (bad)
        out.push(`${region}: ${b.id} is a ${b.kind}, which ${region} does not allow on ${bad}`);
      for (const t of blockTexts(b)) {
        const why = textProblem(t.text);
        if (why) out.push(`${region}: ${b.id}.${t.path}: ${why}`);
      }
    }
  }
  if (total > MAX_PRINT_BLOCKS) out.push(`${total} blocks, cap ${MAX_PRINT_BLOCKS}`);
  if (keep > MAX_KEEP) out.push(`${keep} keep blocks, at most ${MAX_KEEP} per face`);
  return out;
}

/** The frame's regions that draw in boxes of their own: where a part's blocks can land. */
function ownBoxRegions(
  frame: Frame,
  layoutParts: ReadonlyMap<string, PrintPart>,
): Set<BlockRegion> {
  const slots = [
    ...(frame.slots ?? []),
    ...(frame.parts ?? []).flatMap((u) => layoutParts.get(u.part)?.slots ?? []),
  ];
  return new Set(slots.flatMap((s) => (s.type === 'region' ? [s.region] : [])));
}

/**
 * The frame with `baselineFrom` replaced by a plain `baseline`. Per region the frame draws in:
 * the part's blocks minus `drop`, each replaced in place by the frame's own block of the same id,
 * then the frame's other blocks. Part regions the frame aliases or leaves out are not carried. A
 * region the frame declares `omit` keeps the part's blocks and their overrides; the frame's `omitTo`
 * (from the part's `fallback`) tells the engine where they go, else fit reports them `omitted`.
 */
export function expandFrame(
  frame: Frame,
  parts: ReadonlyMap<string, BaselinePart>,
  layoutParts: ReadonlyMap<string, PrintPart>,
  at: string,
  problems: string[],
): Frame {
  const { baselineFrom: from, ...rest } = frame;
  if (!from) return frame;
  const part = parts.get(from.part);
  if (!part) {
    problems.push(`${at}: unknown baseline part ${from.part}`);
    return rest;
  }
  const partIds = new Set(BLOCK_REGIONS.flatMap((r) => (part.regions[r] ?? []).map((b) => b.id)));
  for (const id of from.drop ?? [])
    if (!partIds.has(id)) problems.push(`${at}: drops ${id}, which ${from.part} does not have`);
  const dropped = new Set(from.drop ?? []);
  const drawn = ownBoxRegions(frame, layoutParts);
  const skipped = new Set(from.skip ?? []);
  const omitted = omittedRegions(frame).filter((r) => !skipped.has(r));
  const omitTo: Partial<Record<BlockRegion, BlockRegion>> = { ...frame.omitTo };
  for (const r of omitted) {
    const to = omitTo[r] ?? part.fallback?.[r];
    if (!to) continue;
    if (!drawn.has(to) || skipped.has(to))
      problems.push(`${at}: ${r} is omitted and its fallback ${to} has no boxes of its own here`);
    else omitTo[r] = to;
  }
  const baseline: Partial<Record<BlockRegion, Block[]>> = {};
  for (const r of BLOCK_REGIONS) {
    const own = frame.baseline?.[r] ?? [];
    const ownById = new Map(own.map((b) => [b.id, b]));
    // An omitted region keeps its blocks and overrides: the engine reports them or moves them to its fallback.
    const base =
      (drawn.has(r) && !skipped.has(r)) || omitted.includes(r) ? (part.regions[r] ?? []) : [];
    const used = new Set<string>();
    const list = [
      ...base
        .filter((b) => !dropped.has(b.id))
        .map((b) => {
          used.add(b.id);
          return ownById.get(b.id) ?? b;
        }),
      ...own.filter((b) => !used.has(b.id)),
    ];
    if (list.length > 0) baseline[r] = list;
  }
  return {
    ...rest,
    ...(Object.keys(omitTo).length > 0 ? { omitTo } : {}),
    ...(Object.keys(baseline).length > 0 ? { baseline } : {}),
  };
}

/** The design with every frame's `baselineFrom` resolved; unknown parts and drops go to `problems`. */
export function expandBaselineParts(
  design: PrintDesign,
  parts: ReadonlyMap<string, BaselinePart>,
  layoutParts: ReadonlyMap<string, PrintPart>,
  problems: string[],
): PrintDesign {
  const out = structuredClone(design);
  for (const format of FORMATS) {
    const spec = out.formats[format];
    if (!spec) continue;
    for (const face of ['front', 'back', 'solo'] as const) {
      const f = spec[face];
      if (f)
        spec[face] = expandFrame(f, parts, layoutParts, `${design.id}.${format}.${face}`, problems);
    }
    for (const [size, f] of Object.entries(spec.sizes ?? {})) {
      const key = size as keyof NonNullable<typeof spec.sizes>;
      if (f && spec.sizes)
        spec.sizes[key] = expandFrame(
          f,
          parts,
          layoutParts,
          `${design.id}.${format}.sizes.${size}`,
          problems,
        );
    }
  }
  return out;
}
