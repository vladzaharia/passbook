import { PRINT_DESIGNS } from '../../../generated/print-designs.ts';
import { frameFor } from '../../../passkit/print/frames.ts';
import { resolveId } from '../../../passkit/print/registry.ts';
import type { PrintDesign } from '../../../passkit/print/schema.ts';
import { holderClassOf, resolvePaper } from '../../../passkit/template/paper.ts';
import { designSlots } from '../../../passkit/template/paper-design-slots.ts';
import type { DesignDoc } from '../../../shared/designer-ops/doc.ts';
import { styleOf } from '../../../shared/designer-ops/doc.ts';

type Dict = Record<string, unknown>;

const dictOf = (v: unknown): Dict =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Dict) : {};

const designOf = (doc: DesignDoc): unknown => dictOf(doc.manifest.paper).design;

/**
 * A `paper` op that changes the print design drops what the new one does not offer: slot edits
 * for slots it does not draw, option choices it does not have, and back blocks when it has no
 * back face. Server side: the registry stays out of the web bundle.
 */
export function pruneForDesign(
  before: DesignDoc,
  after: DesignDoc,
  designs: readonly PrintDesign[] = PRINT_DESIGNS,
): DesignDoc {
  if (designOf(before) === designOf(after)) return after;
  const raw = dictOf(after.manifest.paper);
  const paper = resolvePaper(raw);
  const kind = holderClassOf(after.manifest, styleOf(after.passJson));
  const id = typeof raw.design === 'string' ? resolveId(raw.design, designs) : undefined;
  const design = id ? designs.find((d) => d.id === id) : undefined;
  const block: Dict = { ...raw };
  const custom = { ...dictOf(block.custom) };
  // The shared apply drops every slot edit on a design change; only here is the registry known, so the
  // old edits come back when the new design still draws their slots.
  const slots = Object.entries(dictOf(dictOf(dictOf(before.manifest.paper).custom).slots));
  const offered = new Set(designSlots(paper, kind, designs).map((s) => s.id));
  const keep = slots.filter(([slot]) => offered.has(slot));
  if (keep.length === slots.length && keep.length === 0 && !design && !('back' in block))
    return after;
  if (keep.length > 0) custom.slots = Object.fromEntries(keep);
  else delete custom.slots;
  const options = Object.entries(dictOf(custom.options)).filter(
    ([key, value]) =>
      !design || design.options?.some((o) => o.id === key && o.values.includes(String(value))),
  );
  if (options.length > 0) custom.options = Object.fromEntries(options);
  else delete custom.options;
  if (Object.keys(custom).length > 0) block.custom = custom;
  else delete block.custom;
  if (design && !frameFor(design, paper.size, 'back')) delete block.back;
  return { ...after, manifest: { ...after.manifest, paper: block } };
}
