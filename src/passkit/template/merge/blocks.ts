/**
 * Fork merge of `paper.blocks` (print designs 03 3.7, 3.8): base / theirs (the updated source) /
 * ours (the org), per region, blocks by id. Nothing the org wrote is dropped on its own:
 * - an edit against a removal, a different kind for one id and two different adds of one id are
 *   conflicts the reviewer resolves; while unresolved the edited block stays in the result;
 * - an order only theirs changed is taken, one both changed differently is a conflict;
 * - blocks only one side added are kept, in the order `spliceOrder` gives, the same for any key order;
 * - `removed` merges as a set, and a tombstone against a live copy is a conflict, never a silent removal;
 * - `base` is ours: a stale one only shows the baseline notice again, a taken one could hide it;
 * - a result over a limit (8 per region, 24 and 16 tombstones in all, an id twice) is one conflict.
 */
import type { BlockMergeCode } from '../../print/blocks/baseline-codes.ts';
import {
  MAX_BLOCKS_PER_PRINT,
  MAX_BLOCKS_PER_REGION,
  MAX_TOMBSTONES,
} from '../../print/blocks/limits.ts';
import type { Json } from '../../types.ts';
import { byId, listOf } from './list.ts';
import { conflictId, container, decide, isObj, leaf, mapOf, type Rule, type V } from './map.ts';
import { setOf } from './set.ts';
import type { Conflict } from './types.ts';

const kindOf = (v: V) => (isObj(v) ? v.kind : undefined);
const fields = mapOf();

/** A block merges per field only while its kind agrees on every side; otherwise it is atomic. */
const blockItem: Rule = (cx, path, b, o, t) => {
  const from = cx.conflicts.length;
  const same = kindOf(o) === kindOf(t) && (b === undefined || kindOf(b) === kindOf(o));
  const v = (same ? fields : leaf)(cx, path, b, o, t);
  // Ours removed what theirs edited: until a reviewer picks, the edit stays.
  const unresolved = cx.conflicts
    .slice(from)
    .some((c) => c.kind === 'delete-modify' && c.path.length === path.length);
  return v === undefined && unresolved ? t : v;
};

const set = container(setOf, []);
const keepOurs: Rule = (_cx, _path, _b, o) => o;
const regionRule: Rule = container(
  mapOf({ blocks: container(listOf(byId, blockItem), []), removed: set, base: keepOurs }),
);
const merged: Rule = container(mapOf({ regions: container(mapOf({}, regionRule)) }));

type Obj = Record<string, Json>;
const listOfRegion = (v: V, region: string): Json[] => {
  const r = isObj(v) && isObj(v.regions) ? v.regions[region] : undefined;
  return isObj(r) && Array.isArray(r.blocks) ? r.blocks : [];
};
const taggedFrom = (v: V, region: string, id: string): Json | undefined =>
  listOfRegion(v, region).find((x) => isObj(x) && x.from === id);

function codeOf(c: Conflict, depth: number): BlockMergeCode {
  if (c.kind === 'order') return 'PAPER_BLOCK_MERGE_ORDER';
  const [o, t] = [c.ours, c.theirs];
  if (isObj(o as V) && isObj(t as V) && kindOf(o as V) !== kindOf(t as V))
    return 'PAPER_BLOCK_MERGE_KIND';
  const whole = c.path.length <= depth + 4;
  if (whole && (c.kind === 'delete-modify' || c.kind === 'modify-delete'))
    return 'PAPER_BLOCK_MERGE_REMOVED';
  if (whole && c.kind === 'add-add') return 'PAPER_BLOCK_MERGE_ADD';
  return 'PAPER_BLOCK_MERGE_FIELD';
}

/** Tombstones against live copies, then the limits. */
function settle(cx: Parameters<Rule>[0], path: string[], from: number, b: V, o: V, t: V, m: V): V {
  if (!(isObj(m) && isObj(m.regions))) return m;
  const out: Obj = {};
  for (const [region, raw] of Object.entries(m.regions)) {
    if (!(isObj(raw) && Array.isArray(raw.blocks))) {
      out[region] = raw;
      continue;
    }
    let blocks = raw.blocks;
    const removed: string[] = [];
    for (const x of Array.isArray(raw.removed) ? (raw.removed as string[]) : []) {
      const at = blocks.findIndex((e) => isObj(e) && e.from === x);
      const live = blocks[at];
      if (!isObj(live)) {
        removed.push(x);
        continue;
      }
      const at2 = [...path, 'regions', region, 'blocks', String(live.id)];
      const surfaced =
        conflictId(cx.part, at2) in cx.picks ||
        cx.conflicts.slice(from).some((c) => c.path.join('/') === at2.join('/'));
      const [bx, ox, tx] = [b, o, t].map((s) => taggedFrom(s, region, x));
      if (surfaced || (ox !== undefined && tx !== undefined)) continue;
      const n = cx.conflicts.length;
      const kind = ox === undefined ? 'delete-modify' : 'modify-delete';
      const v = decide(cx, [...path, 'regions', region, 'removed', x], kind, bx, ox, tx, {
        code: 'PAPER_BLOCK_MERGE_REMOVED',
      });
      if (cx.conflicts.length > n) continue;
      // A reviewer picked: the removal keeps its tombstone, a kept copy takes the picked content.
      if (v === undefined) {
        removed.push(x);
        blocks = blocks.filter((_, i) => i !== at);
      } else if (isObj(v)) blocks = blocks.map((e, i) => (i === at ? v : e));
    }
    const { removed: _, ...rest } = raw;
    out[region] = { ...rest, blocks, ...(removed.length > 0 ? { removed } : {}) };
  }
  const lists = Object.values(out).map((r) =>
    isObj(r) && Array.isArray(r.blocks) ? r.blocks : [],
  );
  const ids = lists.flat().map((e) => (isObj(e) ? String(e.id) : ''));
  if (
    lists.some((l) => l.length > MAX_BLOCKS_PER_REGION) ||
    ids.length > MAX_BLOCKS_PER_PRINT ||
    new Set(ids).size !== ids.length ||
    Object.values(out).some(
      (r) => isObj(r) && Array.isArray(r.removed) && r.removed.length > MAX_TOMBSTONES,
    )
  )
    return decide(cx, [...path, '#limit'], 'invalid', b, o, t, { code: 'PAPER_BLOCK_MERGE_LIMIT' });
  return { ...m, regions: out };
}

export const blocksRule: Rule = (cx, path, b, o, t) => {
  const from = cx.conflicts.length;
  const v = settle(cx, path, from, b, o, t, merged(cx, path, b, o, t));
  for (const c of cx.conflicts.slice(from)) c.code ??= codeOf(c, path.length);
  return v;
};
