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
import { paperManifestIssues } from '../paper-issues.ts';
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
function hitsOf(m: TemplateManifest, passJson: unknown, designs?: readonly PrintDesign[]): Hit[] {
  return paperManifestIssues(m, { passJson, ...(designs ? { designs } : {}) }).flatMap((i) => {
    const at = i.severity === 'error' ? AT.exec(i.path ?? '') : null;
    if (!at) return [];
    const [, region = '', n] = at;
    const id = n === undefined ? undefined : (listOf(m, region)[Number(n)]?.id as string);
    return [{ key: `${i.code}|${region}`, region, ...(id ? { id } : {}) }];
  });
}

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
  const mine = new Map<string, number>();
  for (const h of hitsOf(ours.manifest, merged.passJson, designs))
    mine.set(h.key, (mine.get(h.key) ?? 0) + 1);
  const om = byId(ours.manifest);
  const saved = cx.part;
  cx.part = 'paper';
  try {
    for (let guard = 0; guard < 32; guard++) {
      const now = hitsOf(merged.manifest, merged.passJson, designs);
      const seen = new Map<string, number>();
      for (const h of now) seen.set(h.key, (seen.get(h.key) ?? 0) + 1);
      const over = now.find((h) => (seen.get(h.key) ?? 0) > (mine.get(h.key) ?? 0));
      if (!over) return;
      const mm = byId(merged.manifest);
      const added = [...mm.entries()].filter(([id, b]) => !eq(om.get(id) as V, b));
      const pick = (f: (id: string, b: Obj & { region: string }) => boolean) =>
        added.filter(([id, b]) => f(id, b)).at(-1);
      const victim =
        pick((id) => id === over.id) ?? pick((_, b) => b.region === over.region) ?? added.at(-1);
      if (!victim) return;
      const [id, theirs] = victim;
      const was = om.get(id);
      revert(
        merged.manifest,
        id,
        was,
        was ? listOf(ours.manifest, was.region).findIndex((b) => b.id === id) : 0,
      );
      const ofId = (c: { path: string[] }) => c.path[c.path.indexOf('blocks') + 1] === id;
      cx.conflicts = cx.conflicts.filter(
        (c) => c.part !== 'paper' || !ofId(c) || c.code === 'PAPER_BLOCK_MERGE_LIMIT',
      );
      const { region: _, ...block } = theirs;
      const { region: __, ...kept } = was ?? { region: '' };
      refuse(cx, [...at, id], was ? kept : undefined, block);
    }
  } finally {
    cx.part = saved;
  }
}
