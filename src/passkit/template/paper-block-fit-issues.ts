/** Save-time fit proof of `paper.blocks` (03 3.5, 3.10): one worst-case layout per save, at the template's size. */
import type { BlockLists } from '../print/blocks/schema.ts';
import { findings, keepIds, worstCase } from '../print/blocks/worst-case.ts';
import { facesOf } from '../print/frames.ts';
import { printContext } from '../print/registry.ts';
import type { PrintDesign } from '../print/schema.ts';
import { fieldKeysIn } from './paper-blocks.ts';
import type { PaperExtras } from './paper-extras.ts';
import type { PaperSize } from './paper-sizes.ts';

type Report = (
  code: string,
  message: string,
  path: string,
  params?: Record<string, string>,
) => void;

/** What each fit event says happened to the block, and what to do about it, for the issue's words. */
const WHAT = {
  cut: ['cut short', 'Shorten it or give its region more room.'],
  moved: ['moved to another region', 'Give its region more room or accept the move.'],
  dropped: ['dropped', 'Give it a region with room.'],
  ellipsized: ['ellipsized', 'Shorten it or give it more room.'],
  overflow: ['out of room', 'Give it a region with room.'],
} as const;

/**
 * Lays the stored lists out once on the longest data, under the template's own options and faces, and
 * reports what fitting did: a `keep` block dropped or not drawn is an error; an ellipsis on it, or
 * any other cut, move or drop, a warning. Only blocks the org stored are reported: the design's own
 * baseline is checked when the design is built. A template has one size, so that is the size sampled. Runs the fitter once for the size; a design without
 * a face at the size reports nothing.
 */
export function fitIssues(
  c: {
    size: PaperSize;
    extras: Pick<PaperExtras, 'faces' | 'custom'>;
    error: Report;
    warn: Report;
  },
  design: PrintDesign | undefined,
  lists: BlockLists,
): void {
  if (!design || Object.values(lists).every((l) => !l?.length)) return;
  const frames = facesOf(design).filter((f) => f.size === c.size);
  if (!frames.length) return;
  const stored = Object.values(lists).flatMap((l) => l ?? []);
  const keeps = keepIds(stored);
  const options = Object.fromEntries(c.extras.custom?.options ?? []);
  const sample = worstCase(
    design,
    c.size,
    lists,
    printContext().parts,
    fieldKeysIn(Object.values(lists)),
    { options, ...(c.extras.faces ? { faces: c.extras.faces } : {}) },
  );
  for (const f of findings(sample, keeps, new Set(stored.map((b) => b.id)))) {
    const found = Object.entries(lists).flatMap(([region, list]) =>
      (list ?? []).flatMap((b, i) =>
        b.id === f.block ? [{ at: `paper.blocks.regions.${region}.blocks.${i}`, block: b }] : [],
      ),
    )[0];
    const at = found?.at ?? 'paper.blocks';
    const label = (found && 'title' in found.block ? found.block.title : undefined) ?? f.block;
    const [what, fix] = WHAT[f.event as keyof typeof WHAT];
    const params = { name: f.block, size: f.size, what, fix };
    if (f.code === 'PAPER_BLOCK_KEEP')
      c.error(
        'PAPER_BLOCK_KEEP',
        `Kept block ${label} is ${what} at ${f.size}. ${fix}`,
        at,
        params,
      );
    else
      c.warn(
        'PAPER_BLOCK_FIT',
        `Block ${label} is ${what} at ${f.size} on long text. ${fix}`,
        at,
        params,
      );
  }
}
