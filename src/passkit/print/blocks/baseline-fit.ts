/** Design-time proof of a design's own baseline (03 3.5): a `keep` block of it is drawn at every size on the worst-case sample. */
import { facesOf } from '../frames.ts';
import type { PrintDesign, PrintPart } from '../schema.ts';
import { blockTexts } from './kinds.ts';
import type { Block, BlockLists, BlockRegion } from './schema.ts';
import { fieldKeysOf } from './scope.ts';
import { findings, keepIds, worstCase } from './worst-case.ts';

/** The errors of a design whose baseline loses a kept block (dropped or not drawn) at some size. */
export function baselineKeepIssues(
  design: PrintDesign,
  parts: ReadonlyMap<string, PrintPart>,
): string[] {
  const out: string[] = [];
  const faces = facesOf(design);
  for (const size of new Set(faces.map((f) => f.size))) {
    const lists: BlockLists = {};
    for (const f of faces.filter((q) => q.size === size))
      for (const [region, list] of Object.entries(f.frame.baseline ?? {}) as [
        BlockRegion,
        Block[],
      ][])
        lists[region] = [...(lists[region] ?? []), ...list];
    const baseline = Object.values(lists).flat();
    const keeps = keepIds(baseline);
    if (keeps.size === 0) continue;
    const fields = baseline.flatMap((b) => blockTexts(b).flatMap((t) => fieldKeysOf(t.text)));
    const sample = worstCase(design, size, lists, parts, fields);
    for (const f of findings(sample, keeps))
      if (f.code === 'PAPER_BLOCK_KEEP')
        out.push(
          `design ${design.id}: kept baseline block ${f.block} is ${f.event} at ${size} on the worst-case sample`,
        );
  }
  return out;
}
