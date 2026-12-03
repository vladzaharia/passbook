import { PRINT_DESIGNS } from '../../../generated/print-designs.ts';
import { paperBindScope } from '../../../passkit/print/blocks/bind.ts';
import { resolveId } from '../../../passkit/print/registry.ts';
import type { PrintDesign } from '../../../passkit/print/schema.ts';
import type { OpContext } from '../../../shared/designer-ops/apply.ts';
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
  ).baseline as OpContext['baselines'];
}

/**
 * What a `paper` op needs to re-seat stored blocks when it changes the design (03 3.7): the
 * baselines of the design left and of the one the patched document names. The rule itself is
 * `switchPaperBlocks`, shared with the designer's reducer.
 */
export function switchContext(
  before: DesignDoc,
  patched: DesignDoc,
  designs: readonly PrintDesign[] = PRINT_DESIGNS,
): OpContext | undefined {
  const switchTo = baselinesOf(patched, designs);
  return switchTo ? { baselines: baselinesOf(before, designs), switchTo } : undefined;
}
