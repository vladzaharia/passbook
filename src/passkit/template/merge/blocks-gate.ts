/**
 * The validity gate of a merged `paper.blocks` (print designs 03 3.7). After the merge, and so after
 * every pick, the merged blocks run through the save-time checks of the template against the merged
 * design. A violation that ours alone already has is not a conflict; one more than ours has is
 * blamed on a block theirs contributed, which goes back to ours' version (or out). That block is
 * one `PAPER_BLOCK_MERGE_LIMIT` conflict; a pick of `theirs` cannot apply it, so it stays,
 * marked `blocked`, and the result is valid for every subset of picks.
 */
import type { PrintDesign } from '../../print/schema.ts';
import type { Json, TemplateManifest } from '../../types.ts';
import { paperManifestIssues } from '../paper-static.ts';
import { conflictId, eq, isObj, type V } from './map.ts';
import type { Cx } from './types.ts';

type Obj = Record<string, Json>;
const AT = /^paper\.blocks\.regions\.([a-z]+)(?:\.blocks\.(\d+))?/;

/** A theirs block that does not fit: ours stays; a `theirs` pick cannot apply, a `ours` pick settles it. */
export function refuse(cx: Cx, path: string[], ours: V, theirs: V): void {
  const id = conflictId(cx.part, path);
  const pick = cx.picks[id];
  if (pick === 'ours' || cx.conflicts.some((c) => c.id === id)) return;
  cx.conflicts.push({
    id,
    part: cx.part,
    path,
    kind: 'invalid',
    ours,
    theirs,
    code: 'PAPER_BLOCK_MERGE_LIMIT',
    ...(pick === 'theirs' ? { blocked: true } : {}),
  });
}

const regionsOf = (m: TemplateManifest): Obj => {
  const blocks = (m as { paper?: { blocks?: { regions?: unknown } } }).paper?.blocks;
  return (isObj(blocks?.regions as V) ? blocks?.regions : {}) as Obj;
};
const listOf = (m: TemplateManifest, r: string): Obj[] => {
  const x = regionsOf(m)[r];
  return (isObj(x) && Array.isArray(x.blocks) ? x.blocks : []) as Obj[];
};
const byId = (m: TemplateManifest): Map<string, Obj & { region: string }> =>
  new Map(
    Object.keys(regionsOf(m)).flatMap((r) =>
      listOf(m, r).map((b) => [b.id as string, { ...b, region: r }] as const),
    ),
  );

interface Hit {
  key: string;
  region: string;
  id?: string;
}
/** The errors that name a region (or a block of it), and the regions the design does not draw. */
function scan(m: TemplateManifest, passJson: unknown, designs?: readonly PrintDesign[]) {
  const hits: Hit[] = [];
  const undrawn = new Set<string>();
  for (const i of paperManifestIssues(m, { passJson, ...(designs ? { designs } : {}) })) {
    const at = AT.exec(i.path ?? '');
    if (!at) continue;
    const [, region = '', n] = at;
    if (i.code === 'PAPER_BLOCK_REGION' && n === undefined) undrawn.add(region);
    if (i.severity !== 'error') continue;
    const id = n === undefined ? undefined : (listOf(m, region)[Number(n)]?.id as string);
    hits.push({ key: `${i.code}|${region}`, region, ...(id ? { id } : {}) });
  }
  return { hits, undrawn };
}

/**
 * The paper keys that choose the frames, so the regions and faces, a template draws: `designIssues`
 * resolves the frame from `size` and `design`, and checks `faces`, `punch` and the design's options
 * (`custom`) against it. There is no single exported list of them.
 */
const DESIGN_KEYS = ['size', 'design', 'custom', 'faces', 'punch'];
const COUNTED = /^(PAPER_BLOCK_CODE|PAPER_BLOCK_KEEP|PAPER_BLOCK)\|/;
type Placed = Obj & { region: string };
/** A block that changes what a face holds: new, another kind, kept or not, linked or moved. */
const shifts = (o: Placed | undefined, b: Placed) =>
  !o || o.kind !== b.kind || !!o.keep !== !!b.keep || o.link !== b.link || o.region !== b.region;
const counts = (key: string, b: Obj) =>
  key.startsWith('PAPER_BLOCK_CODE')
    ? b.kind === 'code'
    : key.startsWith('PAPER_BLOCK_KEEP')
      ? b.keep === true
      : b.kind === 'image';

/** Puts `id` back as ours had it, or takes it out when ours lacked it. */
function revert(
  m: TemplateManifest,
  id: string,
  ours: (Obj & { region: string }) | undefined,
  at: number,
) {
  const regions = regionsOf(m);
  for (const r of Object.keys(regions)) {
    const x = regions[r] as Obj;
    if (Array.isArray(x.blocks)) x.blocks = x.blocks.filter((b) => !isObj(b) || b.id !== id);
  }
  if (!ours) return;
  const { region, ...block } = ours;
  if (!isObj(regions[region] as V)) regions[region] = { blocks: [] };
  const into = regions[region] as Obj;
  (into.blocks as Json[]).splice(Math.min((into.blocks as Json[]).length, at), 0, block);
}

interface Why {
  ours: string;
  theirs: string;
  /** A `theirs` pick would leave an error no block can be blamed for: it stays a blocked conflict. */
  blocks: boolean;
}

/**
 * Theirs changed a key that picks the frames: one conflict that keeps ours' value. A `theirs` pick
 * takes it, unless that leaves an error no block can be blamed for (`blocks`): then ours stays.
 */
function settleDesign(
  cx: Cx,
  merged: { manifest: TemplateManifest },
  ours: { manifest: TemplateManifest },
  at: string[],
  why: Why,
) {
  const path = [...at, '#design'];
  const id = conflictId(cx.part, path);
  const pick = cx.picks[id];
  if (pick === 'theirs' && !why.blocks) return;
  const [mp, op] = [
    (merged.manifest as { paper?: Obj }).paper as Obj,
    (ours.manifest as { paper?: Obj }).paper as Obj,
  ];
  const next: Obj = { ...mp };
  for (const k of DESIGN_KEYS)
    if (op[k] === undefined) delete next[k];
    else next[k] = op[k] as Json;
  (merged.manifest as { paper?: Obj }).paper = next;
  if (pick === 'ours' || cx.conflicts.some((c) => c.id === id)) return;
  const pick1 = (p: Obj) =>
    Object.fromEntries(DESIGN_KEYS.filter((k) => p[k] !== undefined).map((k) => [k, p[k] as Json]));
  cx.conflicts.push({
    id,
    part: cx.part,
    path,
    kind: 'both-changed',
    ours: pick1(op),
    theirs: pick1(mp),
    code: 'PAPER_BLOCK_MERGE_DESIGN',
    text: { ours: why.ours, theirs: why.theirs },
    ...(pick === 'theirs' ? { blocked: true } : {}),
  });
}

/** Reverts what theirs added past the checks. `merged` is changed in place. */
export function gateBlocks(
  cx: Cx,
  merged: { manifest: TemplateManifest; passJson: unknown },
  ours: { manifest: TemplateManifest },
  at: string[],
  designs?: readonly PrintDesign[],
): void {
  if (!Object.keys(regionsOf(merged.manifest)).length) return;
  const paper = (merged.manifest as { paper?: Obj }).paper as Obj;
  merged.manifest = {
    ...merged.manifest,
    paper: { ...paper, blocks: structuredClone(paper.blocks) },
  } as TemplateManifest;
  const was = scan(ours.manifest, merged.passJson, designs);
  const saved = cx.part;
  cx.part = 'paper';
  try {
    const lost = [...scan(merged.manifest, merged.passJson, designs).undrawn].filter(
      (r) => !was.undrawn.has(r) && listOf(ours.manifest, r).length > 0,
    );
    if (lost.length)
      settleDesign(cx, merged, ours, at, {
        ours: `Keeps the blocks of ${lost.join(', ')}.`,
        theirs: `The design does not draw ${lost.join(', ')}.`,
        blocks: false,
      });
    const mine = new Map<string, number>();
    for (const h of was.hits) mine.set(h.key, (mine.get(h.key) ?? 0) + 1);
    const om = byId(ours.manifest);
    for (let guard = 0; guard < 32; guard++) {
      const now = scan(merged.manifest, merged.passJson, designs).hits;
      const seen = new Map<string, number>();
      for (const h of now) seen.set(h.key, (seen.get(h.key) ?? 0) + 1);
      const over = now.find((h) => (seen.get(h.key) ?? 0) > (mine.get(h.key) ?? 0));
      if (!over) return;
      // The block the issue names when theirs touched it; else the blocks that change the count.
      const mm = byId(merged.manifest);
      const named = over.id ? mm.get(over.id) : undefined;
      const counted = COUNTED.test(over.key);
      const victim =
        over.id &&
        named &&
        (counted ? shifts(om.get(over.id), named) : !eq(om.get(over.id) as V, named))
          ? ([over.id, named] as const)
          : counted
            ? [...mm.entries()]
                .filter(([id, b]) => shifts(om.get(id), b) && counts(over.key, b))
                .at(-1)
            : undefined;
      if (!victim) {
        const pm = (merged.manifest as { paper?: Obj }).paper as Obj;
        const po = (ours.manifest as { paper?: Obj }).paper as Obj;
        if (!DESIGN_KEYS.some((k) => !eq(pm[k] as V, po[k] as V))) return;
        settleDesign(cx, merged, ours, at, {
          ours: 'Keeps the size and design that fit the blocks.',
          theirs: 'The size or design puts more on a face than it takes.',
          blocks: true,
        });
        continue;
      }
      const [id, theirs] = victim;
      const was1 = om.get(id);
      revert(
        merged.manifest,
        id,
        was1,
        was1 ? listOf(ours.manifest, was1.region).findIndex((b) => b.id === id) : 0,
      );
      const ofId = (c: { path: string[] }) => c.path[c.path.indexOf('blocks') + 1] === id;
      cx.conflicts = cx.conflicts.filter(
        (c) => c.part !== 'paper' || !ofId(c) || c.code === 'PAPER_BLOCK_MERGE_LIMIT',
      );
      const { region: _, ...block } = theirs;
      const { region: __, ...kept } = was1 ?? { region: '' };
      refuse(cx, [...at, id], was1 ? kept : undefined, block);
    }
  } finally {
    cx.part = saved;
  }
}
