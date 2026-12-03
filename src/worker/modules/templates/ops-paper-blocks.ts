import type { StoredRegions } from '../../../passkit/print/blocks/baseline.ts';
import { switchDesign } from '../../../passkit/print/blocks/baseline-switch.ts';
import { paperBindScope } from '../../../passkit/print/blocks/bind.ts';
import type { BlockRegion } from '../../../passkit/print/blocks/schema.ts';
import { resolveId } from '../../../passkit/print/registry.ts';
import type { PrintDesign } from '../../../passkit/print/schema.ts';
import type { DesignDoc } from '../../../shared/designer-ops/doc.ts';
import { getDesign } from '../print-designs/catalogue.ts';

type Dict = Record<string, unknown>;
type Size = Parameters<typeof getDesign>[1];

const dictOf = (v: unknown): Dict =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Dict) : {};

/** The design a paper block names, with the baselines it draws for this template; undefined when unknown. */
function baselinesOf(doc: DesignDoc, designs: readonly PrintDesign[]) {
  const paper = dictOf(doc.manifest.paper);
  if (typeof paper.design !== 'string' || typeof paper.size !== 'string') return undefined;
  if (!resolveId(paper.design, designs)) return undefined;
  return getDesign(
    paper.design,
    paper.size as Size,
    designs,
    paperBindScope(doc.manifest.paper, doc.passJson),
  ).baseline;
}

/**
 * A `paper` op that changes the design re-seats stored blocks (03 3.7): untouched baseline copies
 * follow the new baseline, edits stay, regions the new design does not draw are kept, not drawn.
 */
export function switchBlocks(
  before: DesignDoc,
  after: DesignDoc,
  designs: readonly PrintDesign[],
): DesignDoc {
  const paper = dictOf(after.manifest.paper);
  const stored = dictOf(paper.blocks).regions as StoredRegions | undefined;
  if (!stored || Object.keys(stored).length === 0) return after;
  const to = baselinesOf(after, designs);
  if (!to) return after;
  const from = baselinesOf(before, designs);
  const drawn = new Set(Object.keys(to) as BlockRegion[]);
  const { regions } = switchDesign({ stored, ...(from ? { from } : {}), to, drawn });
  return {
    ...after,
    manifest: {
      ...after.manifest,
      paper: { ...paper, blocks: { ...dictOf(paper.blocks), regions } },
    },
  };
}
