/**
 * Fork merge of `paper.blocks` (print designs 03 3.7, 3.8). Base / theirs (the updated source) /
 * ours (the org); an unpicked conflict stays ours. Every conflict is about one block id (or one
 * region's order), so a pick never changes another block:
 * - blocks are keyed by id across the whole print with the region as a field, so a move is a field
 *   change and never a copy; an edit against a removal, a different kind for one id and two
 *   different adds of one id are conflicts, and ours (the removal or the edit) stays until picked;
 * - the order of a region is taken from the side that changed it; both sides changing it differently
 *   is one conflict; blocks only one side added are placed after their nearest neighbour;
 * - `removed` merges as a set; theirs' copy of a block ours removed (a tombstone) is a conflict
 *   offering the block; a live copy beats a tombstone, so a pick that restores a block clears it;
 * - `base` is a leaf, so a re-materialised list brings its new hash with its blocks;
 * - over a count limit (8 per region, 24, 16 tombstones) ours is kept whole and theirs' additions are
 *   admitted in order while they fit; each one refused is a conflict, and a `theirs` pick cannot
 *   apply it (it stays, `blocked`, until there is room). The other save-time checks run in
 *   `blocks-gate.ts` on the merged result;
 * - a theirs-added block that repeats the `from` of a live copy of ours loses its tag, so no two
 *   live copies share one; theirs dropping a region ours changed is one conflict that keeps ours.
 */
import {
  BLOCK_REGIONS,
  MAX_BLOCKS_PER_PRINT,
  MAX_BLOCKS_PER_REGION,
  MAX_TOMBSTONES,
} from '../../print/blocks/limits.ts';
import type { Json } from '../../types.ts';
import { refuse } from './blocks-gate.ts';
import {
  container,
  decide,
  eq,
  isObj,
  leaf,
  mapOf,
  type Rule,
  spliceOrder,
  type V,
} from './map.ts';
import { setOf } from './set.ts';
import type { Conflict, Cx } from './types.ts';

type Obj = Record<string, Json>;
interface Item {
  id: string;
  region: string;
  block: Obj;
}

const kindOf = (v: V) => (isObj(v) ? v.kind : undefined);

/** A block merges per field only while its kind agrees on every side; otherwise it is atomic. */
const blockItem: Rule = (cx, path, b, o, t) => {
  const same = kindOf(o) === kindOf(t) && (b === undefined || kindOf(b) === kindOf(o));
  return (same ? mapOf() : leaf)(cx, path, b, o, t);
};
const blocksById = mapOf({}, blockItem);
const tombstones = container(setOf, []);

const regionsOf = (v: V): Obj => (isObj(v) && isObj(v.regions) ? v.regions : {});
const regionNames = (...vs: V[]): string[] => {
  const all = new Set(vs.flatMap((v) => Object.keys(regionsOf(v))));
  const known = BLOCK_REGIONS.filter((r) => all.has(r));
  return [...known, ...[...all].filter((r) => !known.includes(r as never)).sort()];
};
const listOf = (v: V, r: string): Json[] => {
  const x = regionsOf(v)[r];
  return isObj(x) && Array.isArray(x.blocks) ? x.blocks : [];
};
const removedOf = (v: V, r: string): Json[] => {
  const x = regionsOf(v)[r];
  return isObj(x) && Array.isArray(x.removed) ? x.removed : [];
};
const baseOf = (v: V, r: string): V => {
  const x = regionsOf(v)[r];
  return isObj(x) ? x.base : undefined;
};

/** Every block of a print by id, with its region as a field. */
function byId(v: V): Obj {
  const out: Obj = Object.create(null);
  for (const r of Object.keys(regionsOf(v)))
    for (const b of listOf(v, r))
      if (isObj(b) && typeof b.id === 'string') out[b.id] = { ...b, region: r };
  return out;
}
const idsIn = (v: V, r: string): string[] =>
  listOf(v, r).flatMap((b) => (isObj(b) && typeof b.id === 'string' ? [b.id] : []));

/** One region's order: the side that changed it; both changing it differently is a conflict. */
function orderOf(cx: Cx, path: string[], r: string, ids: string[], b: V, o: V, t: V): string[] {
  const common = new Set(ids.filter((i) => [b, o, t].every((s) => idsIn(s, r).includes(i))));
  const [ob, oo, ot] = [b, o, t].map((s) => idsIn(s, r).filter((i) => common.has(i)));
  const sides = { ours: idsIn(o, r), theirs: idsIn(t, r) };
  const keep = new Set(ids);
  let first: 'ours' | 'theirs' = 'ours';
  if (!eq(oo, ot as Json[])) {
    const theirsOnly = !cx.twoWay && eq(oo, ob as Json[]);
    if (theirsOnly) first = 'theirs';
    else if (cx.twoWay || !eq(ot, ob)) {
      const v = decide(cx, [...path, 'regions', r, 'order'], 'order', ob, oo, ot, {
        code: 'PAPER_BLOCK_MERGE_ORDER',
      });
      if (eq(v as V, ot as Json[])) first = 'theirs';
    }
  }
  const second = first === 'ours' ? 'theirs' : 'ours';
  return spliceOrder(sides[first], sides[second], keep);
}

function fits(items: Item[]): boolean {
  const per = new Map<string, number>();
  for (const i of items) per.set(i.region, (per.get(i.region) ?? 0) + 1);
  return (
    [...per.values()].every((n) => n <= MAX_BLOCKS_PER_REGION) &&
    items.length <= MAX_BLOCKS_PER_PRINT
  );
}

const strip = ({ region: _, ...block }: Obj): Obj => block;
const asItem = (id: string, v: V): Item | undefined =>
  isObj(v) && typeof v.region === 'string' ? { id, region: v.region, block: v } : undefined;

/**
 * Over a limit: ours whole, then theirs' additions (and blocks it moved) in order while they fit.
 * Each refused one is a conflict over that block alone.
 */
function admit(cx: Cx, path: string[], items: Item[], ours: Obj): Item[] {
  if (fits(items)) return items;
  const cand = (i: Item) => !eq(ours[i.id] as V, i.block);
  const cur: (Item | undefined)[] = items.map((i) => (cand(i) ? asItem(i.id, ours[i.id]) : i));
  const live = () => cur.filter((i): i is Item => i !== undefined);
  items.forEach((i, at) => {
    if (!cand(i)) return;
    const before = cur[at];
    cur[at] = i;
    if (fits(live())) return;
    cur[at] = before;
    refuse(cx, [...path, i.id], ours[i.id] as V, i.block);
    // What was left to say about its fields is moot: the block stays as ours has it.
    cx.conflicts = cx.conflicts.filter(
      (c) =>
        c.part !== cx.part || c.path[path.length] !== i.id || c.path.length === path.length + 1,
    );
  });
  return live();
}

function codeOf(c: Conflict, depth: number): string {
  if (c.kind === 'order') return 'PAPER_BLOCK_MERGE_ORDER';
  if (isObj(c.ours as V) && isObj(c.theirs as V) && kindOf(c.ours as V) !== kindOf(c.theirs as V))
    return 'PAPER_BLOCK_MERGE_KIND';
  const whole = c.path.length === depth + 1;
  if (whole && (c.kind === 'delete-modify' || c.kind === 'modify-delete'))
    return 'PAPER_BLOCK_MERGE_REMOVED';
  if (whole && c.kind === 'add-add') return 'PAPER_BLOCK_MERGE_ADD';
  return 'PAPER_BLOCK_MERGE_FIELD';
}

/** Theirs dropped a stored region ours changed: ours keeps it unless `theirs` is picked. */
function settleRegions(cx: Cx, path: string[], b: V, o: V, t: V): [V, V] {
  let [oo, tt] = [o, t];
  for (const r of Object.keys(regionsOf(o))) {
    const [rb, ro] = [regionsOf(b)[r], regionsOf(o)[r]];
    if (r in regionsOf(t) || rb === undefined || eq(ro as V, rb as V)) continue;
    const keep = decide(cx, [...path, 'regions', r], 'modify-delete', rb, ro, undefined, {
      code: 'PAPER_BLOCK_MERGE_REGION',
    });
    const set = (v: V, x: Json | undefined): V => {
      const { [r]: _, ...rest } = regionsOf(v);
      return { ...(isObj(v) ? v : {}), regions: x === undefined ? rest : { ...rest, [r]: x } };
    };
    if (keep === undefined) oo = set(oo, undefined);
    else tt = set(tt, ro);
  }
  return [oo, tt];
}

export const blocksRule: Rule = (cx, path, b, o0, t0) => {
  const from = cx.conflicts.length;
  const [o, t] = settleRegions(cx, path, b, o0, t0);
  const [bm, om, tm] = [byId(b), byId(o), byId(t)];
  const merged = (blocksById(cx, path, bm, om, tm) ?? {}) as Obj;
  const names = regionNames(b, o, t, {
    regions: Object.fromEntries(Object.values(merged).map((x) => [(x as Obj).region, {}])),
  });
  const rem = new Map<string, string[]>();
  let items: Item[] = [];
  for (const r of names) {
    const ids = Object.keys(merged).filter((id) => (merged[id] as Obj).region === r);
    for (const id of orderOf(cx, path, r, ids, b, o, t))
      items.push({ id, region: r, block: merged[id] as Obj });
    rem.set(
      r,
      (tombstones(
        cx,
        [...path, 'regions', r, 'removed'],
        removedOf(b, r),
        removedOf(o, r),
        removedOf(t, r),
      ) ?? []) as string[],
    );
  }
  // Theirs' copy of a baseline block ours removed (its tombstone): ours stays unless picked.
  items = items.filter((i) => {
    const x = i.block.from;
    const mine = removedOf(o, i.region).includes(x as string);
    if (typeof x !== 'string' || !mine || i.id in om || i.id in bm) return true;
    return (
      decide(cx, [...path, i.id], 'delete-modify', undefined, undefined, i.block, {
        code: 'PAPER_BLOCK_MERGE_REMOVED',
      }) !== undefined
    );
  });
  // Theirs re-added a block ours still has a live copy of: the new one is free, not a second copy.
  // Once ours' copy is gone (its removal picked), the new one takes the tag over.
  const live = new Set(
    items.flatMap((i) =>
      i.id in om && typeof i.block.from === 'string' ? [`${i.region}/${i.block.from}`] : [],
    ),
  );
  items = items.map((i) => {
    const { from: x, fromHash: _, ...free } = i.block;
    return !(i.id in om) && typeof x === 'string' && live.has(`${i.region}/${x}`)
      ? { ...i, block: free }
      : i;
  });
  items = admit(cx, path, items, om);
  const regions: Obj = {};
  for (const r of names) {
    const blocks = items.filter((i) => i.region === r).map((i) => strip(i.block));
    const live = new Set(blocks.flatMap((x) => (typeof x.from === 'string' ? [x.from] : [])));
    // A live copy beats a tombstone.
    const all = (rem.get(r) ?? []).filter((x) => !live.has(x));
    const mine = new Set(removedOf(o, r) as string[]);
    const extra = all.filter((x) => !mine.has(x));
    const room = Math.max(0, MAX_TOMBSTONES - all.filter((x) => mine.has(x)).length);
    const removed = [
      ...all.filter((x) => mine.has(x)),
      ...extra.filter((x, n) => {
        if (n < room) return true;
        refuse(cx, [...path, 'regions', r, 'removed', x], undefined, x);
        return false;
      }),
    ];
    const base = leaf(
      cx,
      [...path, 'regions', r, 'base'],
      baseOf(b, r),
      baseOf(o, r),
      baseOf(t, r),
    );
    if (blocks.length === 0 && removed.length === 0 && !(r in regionsOf(o))) continue;
    regions[r] = {
      blocks: blocks as Json[],
      ...(removed.length > 0 ? { removed } : {}),
      ...(typeof base === 'string' ? { base } : {}),
    };
  }
  for (const c of cx.conflicts.slice(from)) c.code ??= codeOf(c, path.length);
  return Object.keys(regions).length === 0 && o === undefined ? undefined : { regions };
};
