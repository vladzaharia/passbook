import { PRINT_DESIGNS } from '../../../generated/print-designs.ts';
import { frameFor } from '../../../passkit/print/frames.ts';
import { defaultDesign, resolveId } from '../../../passkit/print/registry.ts';
import type { PrintDesign } from '../../../passkit/print/schema.ts';
import { holderClassOf, resolvePaper } from '../../../passkit/template/paper.ts';
import { slotsOf } from '../../../passkit/template/paper-design-issues.ts';
import type { DesignDoc } from '../../../shared/designer-ops/doc.ts';
import { styleOf } from '../../../shared/designer-ops/doc.ts';
import { paperDesignOf, pruneCustom } from '../../../shared/designer-ops/paper-switch.ts';

type Dict = Record<string, unknown>;

const dictOf = (v: unknown): Dict =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Dict) : {};

/**
 * A `paper` op that changes the print design (blocks are re-seated by `switchPaperBlocks`) drops what the new one does not offer: slot edits
 * for slots it does not draw, option choices it does not have, and back blocks when it has no
 * back face. Server side: the registry stays out of the web bundle.
 */
export function pruneForDesign(
  before: DesignDoc,
  after: DesignDoc,
  designs: readonly PrintDesign[] = PRINT_DESIGNS,
): DesignDoc {
  if (paperDesignOf(before.manifest.paper) === paperDesignOf(after.manifest.paper)) return after;
  return pruneRest(after, designs);
}

function pruneRest(after: DesignDoc, designs: readonly PrintDesign[]): DesignDoc {
  const raw = dictOf(after.manifest.paper);
  const paper = resolvePaper(raw);
  const kind = holderClassOf(after.manifest, styleOf(after.passJson));
  const id = typeof raw.design === 'string' ? resolveId(raw.design, designs) : undefined;
  const design = id ? designs.find((d) => d.id === id) : undefined;
  const block: Dict = { ...raw };
  const placed = design ?? defaultDesign(kind, paper.size, designs);
  const slotsOfDesign = placed ? [...slotsOf(placed)].map(([id, type]) => ({ id, type })) : [];
  const pruned = pruneCustom(block.custom, {
    slots: slotsOfDesign,
    options: placed?.options,
  });
  if (pruned.slotEdits === 0 && pruned.options === 0 && !design && !('back' in block)) return after;
  if (pruned.custom) block.custom = pruned.custom;
  else delete block.custom;
  if (design && !frameFor(design, paper.size, 'back')) delete block.back;
  return { ...after, manifest: { ...after.manifest, paper: block } };
}
