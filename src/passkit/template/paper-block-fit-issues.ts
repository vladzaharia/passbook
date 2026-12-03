/** Save-time fit proof of `paper.blocks` (03 3.5, 3.10): one worst-case layout per save, at the template's size. */
import type { BlockLists } from '../print/blocks/schema.ts';
import { findings, keepIds, worstCase } from '../print/blocks/worst-case.ts';
import { facesOf } from '../print/frames.ts';
import { printContext } from '../print/registry.ts';
import type { PrintDesign } from '../print/schema.ts';
import { fieldKeysIn } from './paper-blocks.ts';
import type { PaperSize } from './paper-sizes.ts';

type Report = (
  code: string,
  message: string,
  path: string,
  params?: Record<string, string>,
) => void;

/** What each fit event says happened to the block, for the issue's words. */
const WHAT = {
  cut: 'cut short',
  moved: 'moved to another region',
  dropped: 'dropped',
  ellipsized: 'ellipsized',
  overflow: 'out of room',
} as const;

/**
 * Lays the lists out once on the longest data and reports what fitting did: a `keep` block that is
 * dropped, ellipsized or out of room is an error, any other cut, move or drop a warning. Runs the
 * fitter once for the size; a design without a face at the size reports nothing.
 */
export function fitIssues(
  c: { size: PaperSize; error: Report; warn: Report },
  design: PrintDesign | undefined,
  lists: BlockLists,
): void {
  if (!design || Object.values(lists).every((l) => !l?.length)) return;
  const frames = facesOf(design).filter((f) => f.size === c.size);
  if (!frames.length) return;
  const baseline = frames.flatMap((f) => Object.values(f.frame.baseline ?? {}));
  const keeps = keepIds(...Object.values(lists), ...baseline);
  const sample = worstCase(
    design,
    c.size,
    lists,
    printContext().parts,
    fieldKeysIn(Object.values(lists)),
  );
  for (const f of findings(sample, keeps)) {
    const where = Object.entries(lists).flatMap(([region, list]) =>
      (list ?? []).flatMap((b, i) =>
        b.id === f.block ? [`paper.blocks.regions.${region}.blocks.${i}`] : [],
      ),
    );
    // A block of the design's own baseline sits on no stored row: the list is the nearest path.
    const at = where[0] ?? 'paper.blocks';
    const params = { name: f.block, size: f.size, what: WHAT[f.event as keyof typeof WHAT] };
    if (f.code === 'PAPER_BLOCK_KEEP')
      c.error(
        'PAPER_BLOCK_KEEP',
        `A kept block is ${params.what} on the longest data at ${f.size}. Shorten it or give it more room.`,
        at,
        params,
      );
    else c.warn('PAPER_BLOCK_FIT', `Block ${f.block} is ${params.what} at ${f.size}.`, at, params);
  }
}
