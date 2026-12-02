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

/** What a block prints: kind and fields, not id, tags or per-pass data. An absent `keep` and `keep: false` are the same. */
function content(b: Block): Record<string, unknown> {
  const { id: _i, from: _f, fromHash: _h, keep, ...rest } = b;
  return keep === true ? { ...rest, keep } : rest;
}

/** 16 hex of a block's printed content: the `fromHash` a copy is stored with. */
export const contentHash = (b: Block): string =>
  sha1Hex(new TextEncoder().encode(canonical(content(b)))).slice(0, 16);

/** Content equality that ignores where a block came from and what it was called. */
export const sameBlock = (a: Block, b: Block): boolean => contentHash(a) === contentHash(b);

/**
 * A tagged copy is untouched when its content still hashes to the `fromHash` it was stored with.
 * Older copies have no `fromHash`: they count as untouched only when equal to a baseline block
 * given in `refs` (the current one), else as edited, so an edit is never overwritten.
 */
export const isUntouched = (b: Block, ...refs: (Block | undefined)[]): boolean =>
  b.fromHash ? contentHash(b) === b.fromHash : refs.some((r) => r !== undefined && sameBlock(b, r));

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
    return { ...b, id, from: b.id, fromHash: contentHash(b) } as Block;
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
    fromHash: contentHash(src),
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
  /** Ids of untouched copies whose baseline block has changed: reset rebuilds them. */
  outdated: string[];
  /** Ids of copies the org edited: never overwritten. */
  edited: string[];
  code?: 'PAPER_BASELINE';
}

/**
 * Compares a stored region with the current baseline. With a `base`, changed when its hash differs
 * (so "Keep mine" holds). Without one (older documents) it is worked out from the blocks: any
 * candidate, orphan or outdated copy makes it changed.
 */
export function baselineStatus(baseline: Baseline, stored: RegionList | undefined): BaselineStatus {
  const hash = baselineHash(baseline);
  if (!stored) return { state: 'absent', hash, added: [], orphaned: [], outdated: [], edited: [] };
  const live = new Set(stored.blocks.flatMap((b) => (b.from ? [b.from] : [])));
  const gone = new Set(stored.removed ?? []);
  const added = baseline.filter((b) => !live.has(b.id) && !gone.has(b.id));
  const byId = new Map(baseline.map((b) => [b.id, b]));
  const tagged = stored.blocks.filter((b) => b.from);
  const orphaned = tagged.filter((b) => !byId.has(b.from as string)).map((b) => b.id);
  const known = tagged.filter((b) => byId.has(b.from as string));
  const kept = (b: Block) => isUntouched(b, byId.get(b.from as string));
  const edited = known.filter((b) => !kept(b)).map((b) => b.id);
  const outdated = known
    .filter((b) => kept(b) && !sameBlock(b, byId.get(b.from as string) as Block))
    .map((b) => b.id);
  // Without `base` or `fromHash` an edit and a changed baseline look alike: a copy that differs counts.
  const legacy = known.some(
    (b) => b.fromHash === undefined && !sameBlock(b, byId.get(b.from as string) as Block),
  );
  const changed =
    stored.base === undefined
      ? added.length > 0 || orphaned.length > 0 || outdated.length > 0 || legacy
      : stored.base !== hash;
  return {
    state: changed ? 'changed' : 'current',
    hash,
    added,
    orphaned,
    outdated,
    edited,
    ...(changed ? { code: 'PAPER_BASELINE' as const } : {}),
  };
}

/** "Keep mine": the list is now recorded as seen against this baseline. Candidates stay listed by `baselineStatus`. */
export const acceptBaseline = (baseline: Baseline, list: RegionList): RegionList => ({
  ...list,
  base: baselineHash(baseline),
});

export interface ResetOptions {
  /** Also replace copies the org edited. Default keeps them, tagged, in the baseline block's place. */
  discardEdits?: boolean;
}

/**
 * Reset region: the baseline's blocks in baseline order, tombstones cleared, then the org's own
 * blocks. An untouched copy is replaced by the baseline block (never duplicated). An edited copy
 * is never overwritten: it keeps its id and stays in its baseline block's place, still tagged.
 * A copy tagged from a block the design no longer has becomes a free block. Refused when the
 * result would pass the region cap.
 */
export function resetRegion(
  baseline: Baseline,
  stored: RegionList | undefined,
  taken: ReadonlySet<string> = new Set(),
  opts: ResetOptions = {},
): Outcome<{ list: RegionList; keptEdited: string[] }> {
  const own: Block[] = [];
  const edited = new Map<string, Block>();
  const keptEdited: string[] = [];
  for (const b of stored?.blocks ?? []) {
    const ref = b.from ? baseline.find((x) => x.id === b.from) : undefined;
    if (!b.from || !ref) {
      const { from: _f, fromHash: _h, ...free } = b;
      own.push(b.from ? (free as Block) : b);
      if (b.from) keptEdited.push(b.id);
    } else if (!isUntouched(b, ref) && !opts.discardEdits) {
      keptEdited.push(b.id);
      // A second edited copy of one baseline block stays too, as a free block.
      if (edited.has(b.from)) {
        const { from: _f, fromHash: _h, ...free } = b;
        own.push(free as Block);
      } else edited.set(b.from, b);
    }
  }
  // The org's ids stay as they are (merges and ops address them); a clash re-issues the baseline's.
  const used = new Set([...taken, ...idsOf(own), ...[...edited.values()].map((b) => b.id)]);
  const blocks = baseline.map((src) => {
    const kept = edited.get(src.id);
    if (kept) return kept;
    const id = issueId(src, used);
    used.add(id);
    return { ...src, id, from: src.id, fromHash: contentHash(src) } as Block;
  });
  if (blocks.length + own.length > MAX_BLOCKS_PER_REGION)
    return refuse(
      'PAPER_BASELINE_FULL',
      `Reset needs room: at most ${MAX_BLOCKS_PER_REGION} blocks.`,
    );
  return done({
    list: { blocks: [...blocks, ...own], base: baselineHash(baseline) },
    keptEdited,
  });
}
