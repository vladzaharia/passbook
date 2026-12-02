/**
 * Baselines (print designs 03 3.7): what a region draws when the org stored no list, how the first
 * edit stores one, tombstones, reset, and what is offered when the design's baseline changes.
 * Pure: no registry, no clock. The designer ops (server and web) call these with the baseline they
 * load for the design; nothing here edits a stored list except the function asked to.
 *
 * Rules that hold throughout: a stored list is the org's. A baseline block it has neither kept nor
 * removed is a candidate, never inserted or dropped on its own. A copy the org edited is never
 * overwritten. A refusal leaves the list as it was.
 */
import { sha1Hex } from '../../template/merge/sha1.ts';
import type { BaselineCode } from './baseline-codes.ts';
import {
  type Block,
  type BlockRegion,
  MAX_BLOCKS_PER_REGION,
  MAX_TOMBSTONES,
  type RegionList,
} from './schema.ts';

/** A design's block list for one region: the same at every size of the design (R1a). */
export type Baseline = readonly Block[];
export type Baselines = Partial<Record<BlockRegion, Baseline>>;
export type StoredRegions = Partial<Record<BlockRegion, RegionList>>;

export type Outcome<T> =
  | { ok: true; value: T }
  | { ok: false; code: BaselineCode; message: string };
const refuse = (code: BaselineCode, message: string): Outcome<never> => ({
  ok: false,
  code,
  message,
});
const done = <T>(value: T): Outcome<T> => ({ ok: true, value });

function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    const r = v as Record<string, unknown>;
    return `{${Object.keys(r)
      .sort()
      .filter((k) => r[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canonical(r[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

/** The `base` of a region: 16 hex of the baseline's content in order, so a reorder or an edit changes it. */
export const baselineHash = (baseline: Baseline): string =>
  sha1Hex(new TextEncoder().encode(canonical(baseline))).slice(0, 16);

/** Content equality that ignores where a block came from and what it was called. */
export const sameBlock = (a: Block, b: Block): boolean =>
  canonical({ ...a, id: undefined, from: undefined }) ===
  canonical({ ...b, id: undefined, from: undefined });

/** Every block id the print uses outside `except`: what a re-issued id must avoid. */
export function takenIds(regions: StoredRegions, except?: BlockRegion): Set<string> {
  const out = new Set<string>();
  for (const [r, list] of Object.entries(regions))
    if (r !== except) for (const b of list?.blocks ?? []) out.add(b.id);
  return out;
}

/** Baseline ids are canonical; one that another block already uses is re-issued as `<kind>-<n>`. */
export function issueId(b: Block, taken: ReadonlySet<string>): string {
  if (!taken.has(b.id)) return b.id;
  for (let n = 1; ; n++) if (!taken.has(`${b.kind}-${n}`)) return `${b.kind}-${n}`;
}

const idsOf = (blocks: readonly Block[]) => new Set(blocks.map((b) => b.id));

/** Absent = baseline (applied at read, never stored). A stored list wins whole, tombstones included. */
export const effectiveBlocks = (baseline: Baseline, stored: RegionList | undefined): Baseline =>
  stored ? stored.blocks : baseline;

/** First edit: the baseline's blocks tagged `from` their own id, and the hash they came from. */
export function materialise(
  baseline: Baseline,
  taken: ReadonlySet<string> = new Set(),
): RegionList {
  const used = new Set(taken);
  const blocks = baseline.map((b) => {
    const id = issueId(b, used);
    used.add(id);
    return { ...b, id, from: b.id } as Block;
  });
  return { blocks, base: baselineHash(baseline) };
}

/** Where a baseline block goes: after its nearest live predecessor, else before its nearest live successor, else last. */
function placeAt(baseline: Baseline, blocks: readonly Block[], baselineId: string): number {
  const live = new Map(blocks.flatMap((b, i) => (b.from ? [[b.from, i] as const] : [])));
  const at = baseline.findIndex((b) => b.id === baselineId);
  for (let i = at - 1; i >= 0; i--) {
    const p = live.get((baseline[i] as Block).id);
    if (p !== undefined) return p + 1;
  }
  for (let i = at + 1; i < baseline.length; i++) {
    const n = live.get((baseline[i] as Block).id);
    if (n !== undefined) return n;
  }
  return blocks.length;
}

const withRemoved = (list: RegionList, removed: string[]): RegionList => {
  const { removed: _, ...rest } = list;
  return removed.length > 0 ? { ...rest, removed } : rest;
};

/** Removing a tagged block leaves a tombstone, so rebuilds and design switches never bring it back. */
export function removeBlock(list: RegionList, id: string): Outcome<RegionList> {
  const at = list.blocks.findIndex((b) => b.id === id);
  const gone = list.blocks[at];
  if (!gone) return refuse('PAPER_BASELINE_NOT_FOUND', `No block ${id} here.`);
  const blocks = list.blocks.filter((_, i) => i !== at);
  const removed = gone.from
    ? [...new Set([...(list.removed ?? []), gone.from])]
    : (list.removed ?? []);
  if (removed.length > MAX_TOMBSTONES)
    return refuse('PAPER_BASELINE_TOMBSTONES', `At most ${MAX_TOMBSTONES} removed blocks.`);
  return done(withRemoved({ ...list, blocks }, removed));
}

/**
 * Puts a baseline block back: a restore when it was removed (its tombstone clears), an adoption of
 * a candidate otherwise. `base` is left as it is: adding one block does not accept the new baseline.
 * `taken` is the ids of the other regions, for a re-issued id.
 */
export function addBaselineBlock(
  baseline: Baseline,
  list: RegionList,
  baselineId: string,
  taken: ReadonlySet<string> = new Set(),
): Outcome<RegionList> {
  const src = baseline.find((b) => b.id === baselineId);
  if (!src) return refuse('PAPER_BASELINE_UNKNOWN', `The design has no block ${baselineId}.`);
  if (list.blocks.some((b) => b.from === baselineId))
    return refuse('PAPER_BASELINE_LIVE', `Block ${baselineId} is already here.`);
  if (list.blocks.length >= MAX_BLOCKS_PER_REGION)
    return refuse('PAPER_BASELINE_FULL', `At most ${MAX_BLOCKS_PER_REGION} blocks here.`);
  const id = issueId(src, new Set([...taken, ...idsOf(list.blocks)]));
  const blocks = [...list.blocks];
  blocks.splice(placeAt(baseline, blocks, baselineId), 0, {
    ...src,
    id,
    from: baselineId,
  } as Block);
  return done(
    withRemoved(
      { ...list, blocks },
      (list.removed ?? []).filter((x) => x !== baselineId),
    ),
  );
}

export interface BaselineStatus {
  /** `absent`: nothing stored, the baseline draws. `changed`: show PAPER_BASELINE. */
  state: 'absent' | 'current' | 'changed';
  hash: string;
  /** Candidates: baseline blocks the list has neither kept nor removed. */
  added: Block[];
  /** Ids of stored blocks tagged from a baseline block the design no longer has. Kept as they are. */
  orphaned: string[];
  /** Ids of tagged blocks that differ from the current baseline block: an edit or a changed baseline. */
  differing: string[];
  code?: 'PAPER_BASELINE';
}

/**
 * Compares a stored region with the current baseline. Changed when the hash differs from `base`;
 * a region with no `base` (older, merged or hand-edited) counts as changed only when it has
 * candidates or orphans, so it cannot claim to be current when it may not be.
 */
export function baselineStatus(baseline: Baseline, stored: RegionList | undefined): BaselineStatus {
  const hash = baselineHash(baseline);
  if (!stored) return { state: 'absent', hash, added: [], orphaned: [], differing: [] };
  const live = new Set(stored.blocks.flatMap((b) => (b.from ? [b.from] : [])));
  const gone = new Set(stored.removed ?? []);
  const added = baseline.filter((b) => !live.has(b.id) && !gone.has(b.id));
  const byId = new Map(baseline.map((b) => [b.id, b]));
  const tagged = stored.blocks.filter((b) => b.from);
  const orphaned = tagged.filter((b) => !byId.has(b.from as string)).map((b) => b.id);
  const differing = tagged
    .filter((b) => byId.has(b.from as string) && !sameBlock(b, byId.get(b.from as string) as Block))
    .map((b) => b.id);
  const changed =
    stored.base === undefined ? added.length > 0 || orphaned.length > 0 : stored.base !== hash;
  return {
    state: changed ? 'changed' : 'current',
    hash,
    added,
    orphaned,
    differing,
    ...(changed ? { code: 'PAPER_BASELINE' as const } : {}),
  };
}

/** "Keep mine": the list is now recorded as seen against this baseline. Candidates stay listed by `baselineStatus`. */
export const acceptBaseline = (baseline: Baseline, list: RegionList): RegionList => ({
  ...list,
  base: baselineHash(baseline),
});

export interface ResetOptions {
  /** Also drop tagged copies the org edited (and orphans). Default keeps them as the org's own blocks. */
  discardEdits?: boolean;
}

/**
 * Reset region: the baseline's blocks in baseline order, tombstones cleared, then the org's own
 * blocks. Untouched tagged copies are rebuilt from the baseline. A tagged copy that differs from
 * the baseline (an edit, or an older baseline: they cannot be told apart) is never overwritten: it
 * stays after the baseline blocks as the org's own block, `from` cleared, its id kept.
 * Refused when the result would pass the region cap.
 */
export function resetRegion(
  baseline: Baseline,
  stored: RegionList | undefined,
  taken: ReadonlySet<string> = new Set(),
  opts: ResetOptions = {},
): Outcome<{ list: RegionList; keptEdited: string[] }> {
  const own: Block[] = [];
  const keptEdited: string[] = [];
  for (const b of stored?.blocks ?? []) {
    const ref = b.from ? baseline.find((x) => x.id === b.from) : undefined;
    if (!b.from) own.push(b);
    else if (ref && sameBlock(b, ref)) continue;
    else if (!opts.discardEdits) {
      const { from: _, ...free } = b;
      own.push(free as Block);
      keptEdited.push(b.id);
    }
  }
  // The org's ids stay as they are (merges and ops address them); a clash re-issues the baseline's.
  const list = materialise(baseline, new Set([...taken, ...idsOf(own)]));
  if (list.blocks.length + own.length > MAX_BLOCKS_PER_REGION)
    return refuse(
      'PAPER_BASELINE_FULL',
      `Reset needs room: at most ${MAX_BLOCKS_PER_REGION} blocks.`,
    );
  return done({ list: { ...list, blocks: [...list.blocks, ...own] }, keptEdited });
}
