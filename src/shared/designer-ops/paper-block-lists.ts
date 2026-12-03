import { blockTexts } from '@/passkit/print/blocks/kinds.ts';
import {
  MAX_CODES_PER_FACE,
  MAX_IMAGES_PER_FACE,
  MAX_KEEP,
} from '@/passkit/print/blocks/limits.ts';
import { allowedKinds } from '@/passkit/print/blocks/regions.ts';
import {
  Block,
  type BlockRegion,
  type Block as BlockT,
  type RegionList,
} from '@/passkit/print/blocks/schema.ts';
import { textProblem } from '@/passkit/print/blocks/scope.ts';

export type Dict = Record<string, unknown>;
export type Lists = Partial<Record<BlockRegion, RegionList>>;

/** The design's own block list per region (03 3.7): where a region's first edit starts from. */
export type Baselines = Partial<Record<BlockRegion, readonly BlockT[]>>;

/** The face each region is drawn on, for the template's size and options: the design detail's `regionFaces`. */
export type RegionFaces = Partial<Record<BlockRegion, string>>;

/** What a region takes on the face it is drawn on: the kinds its slot allows and its block cap (the design detail's `regionRules`). */
export interface RegionRule {
  allow: readonly BlockT['kind'][];
  cap: number;
}
export type RegionRules = Partial<Record<BlockRegion, RegionRule>>;

/** A refused block op: the message names the limit, `code` is stable for the UI and the API. */
export type BlockOpCode =
  | 'BLOCK_REGION_FULL'
  | 'BLOCK_PRINT_FULL'
  | 'BLOCK_KEEP_LIMIT'
  | 'BLOCK_NOT_FOUND'
  | 'BLOCK_INVALID'
  | 'BLOCK_ID_TAKEN'
  | 'BLOCK_CROSS_FACE'
  | 'PAPER_BLOCK_REGION'
  | 'PAPER_BLOCK_CODE'
  | 'PAPER_BASELINE_UNKNOWN'
  | 'PAPER_BASELINE_LIVE'
  | 'PAPER_BASELINE_FULL'
  | 'PAPER_BASELINE_NOT_FOUND'
  | 'PAPER_BASELINE_TOMBSTONES';

export class BlockOpError extends Error {
  readonly code: BlockOpCode;
  constructor(code: BlockOpCode, message: string) {
    super(message);
    this.name = 'BlockOpError';
    this.code = code;
  }
}

export function checkBlock(b: unknown): BlockT {
  const parsed = Block.safeParse(b);
  if (!parsed.success)
    throw new BlockOpError('BLOCK_INVALID', parsed.error.issues[0]?.message ?? 'Invalid block.');
  for (const { text } of blockTexts(parsed.data)) {
    const problem = textProblem(text);
    if (problem) throw new BlockOpError('BLOCK_INVALID', problem);
  }
  return parsed.data;
}

export const all = (lists: Lists): BlockT[] => Object.values(lists).flatMap((l) => l?.blocks ?? []);

/**
 * Every id the print uses: the stored blocks of each region, and the baseline blocks of each region
 * with no stored list (those draw as they are). `except` leaves one region out, for ops that rebuild it.
 */
export function idSpace(lists: Lists, baselines: Baselines, except?: BlockRegion): Set<string> {
  const out = new Set<string>();
  for (const r of new Set([...Object.keys(lists), ...Object.keys(baselines)]) as Set<BlockRegion>) {
    if (r === except) continue;
    for (const b of lists[r] ? lists[r].blocks : (baselines[r] ?? [])) out.add(b.id);
  }
  return out;
}

/** Ids a new id must avoid: the id space and every baseline id, so a later reset cannot collide. */
export function reservedIds(lists: Lists, baselines: Baselines): Set<string> {
  const out = idSpace(lists, baselines);
  for (const base of Object.values(baselines)) for (const b of base ?? []) out.add(b.id);
  return out;
}

/** After every op: ids are unique across the print, and no tombstone names a block its region holds. */
export function checkInvariant(lists: Lists, baselines: Baselines): void {
  const seen = new Set<string>();
  const regions = new Set([...Object.keys(lists), ...Object.keys(baselines)]) as Set<BlockRegion>;
  for (const r of regions) {
    const list = lists[r];
    for (const b of list ? list.blocks : (baselines[r] ?? [])) {
      if (seen.has(b.id)) throw new BlockOpError('BLOCK_ID_TAKEN', `Block ${b.id} exists.`);
      seen.add(b.id);
    }
    for (const t of list?.removed ?? [])
      if (list?.blocks.some((b) => b.id === t || b.from === t))
        throw new BlockOpError('BLOCK_ID_TAKEN', `Block ${t} is removed and present.`);
  }
}

export function freshId(taken: ReadonlySet<string>, kind: string): string {
  for (let n = 1; ; n++) if (!taken.has(`${kind}-${n}`)) return `${kind}-${n}`;
}

export function locate(lists: Lists, id: string): { region: BlockRegion; index: number } {
  for (const [region, list] of Object.entries(lists) as [BlockRegion, RegionList][]) {
    const index = list.blocks.findIndex((b) => b.id === id);
    if (index >= 0) return { region, index };
  }
  throw new BlockOpError('BLOCK_NOT_FOUND', `No block ${id}.`);
}

/** The blocks that count toward the limits: those of regions the design draws (all when none is known). */
export function counted(lists: Lists, drawn: ReadonlySet<BlockRegion> | undefined): BlockT[] {
  return Object.entries(lists).flatMap(([region, l]) =>
    !drawn || drawn.has(region as BlockRegion) ? (l?.blocks ?? []) : [],
  );
}

/** What save refuses per face (03 3.9): three kept blocks, one code and two images. */
export function checkKeep(
  lists: Lists,
  drawn: ReadonlySet<BlockRegion> | undefined,
  faces: RegionFaces = {},
): void {
  const per = new Map<string, { keep: number; code: number; image: number }>();
  for (const [region, l] of Object.entries(lists)) {
    if (drawn && !drawn.has(region as BlockRegion)) continue;
    const n = per.get(faces[region as BlockRegion] ?? '') ?? { keep: 0, code: 0, image: 0 };
    per.set(faces[region as BlockRegion] ?? '', n);
    for (const b of l?.blocks ?? []) {
      if (b.keep) n.keep++;
      if (b.kind === 'code') n.code++;
      if (b.kind === 'image') n.image++;
    }
  }
  for (const n of per.values()) {
    if (n.keep > MAX_KEEP)
      throw new BlockOpError('BLOCK_KEEP_LIMIT', `At most ${MAX_KEEP} blocks can be kept.`);
    if (n.code > MAX_CODES_PER_FACE)
      throw new BlockOpError('BLOCK_INVALID', `A face takes ${MAX_CODES_PER_FACE} code.`);
    if (n.image > MAX_IMAGES_PER_FACE)
      throw new BlockOpError('BLOCK_INVALID', `A face takes ${MAX_IMAGES_PER_FACE} images.`);
  }
}

/**
 * A block lands only in a region the design draws whose slot takes its kind. Refused with the codes
 * save reports: `PAPER_BLOCK_CODE` for a code, `PAPER_BLOCK_REGION` otherwise. Without `rules` the
 * stock decides.
 */
export function checkAdmit(
  region: BlockRegion,
  kind: BlockT['kind'],
  drawn: ReadonlySet<BlockRegion> | undefined,
  faces: RegionFaces,
  strip: boolean,
  rules?: RegionRules,
): void {
  if (drawn && !drawn.has(region))
    throw new BlockOpError('PAPER_BLOCK_REGION', `This design does not draw ${region}.`);
  const stock = faces[region] === 'solo' ? 'card-solo' : strip ? 'strip' : 'page';
  const takes = rules?.[region]?.allow ?? allowedKinds(region, stock);
  if (takes.includes(kind)) return;
  if (kind === 'code')
    throw new BlockOpError('PAPER_BLOCK_CODE', 'A code does not go on this face.');
  throw new BlockOpError('PAPER_BLOCK_REGION', `${region} takes no ${kind}.`);
}

/** A region holds its slot's cap of blocks (a card front's `lead`: 3); a `keep` block may pass it, as in fitting. */
export function checkCap(lists: Lists, region: BlockRegion, rules?: RegionRules): void {
  const cap = rules?.[region]?.cap;
  if (cap !== undefined && (lists[region]?.blocks.filter((b) => !b.keep).length ?? 0) > cap)
    throw new BlockOpError('BLOCK_REGION_FULL', `At most ${cap} blocks here.`);
}

export const refused = (r: { ok: false; code: string; message: string }) =>
  new BlockOpError(
    (r.code === 'PAPER_BASELINE' ? 'BLOCK_INVALID' : r.code) as BlockOpCode,
    r.message,
  );
