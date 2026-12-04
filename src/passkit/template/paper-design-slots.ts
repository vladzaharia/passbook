import { PRINT_DESIGNS } from '../../generated/print-designs.ts';
import { frameFor, layoutPage, placeSlots } from '../print/frames.ts';
import { defaultDesign, printContext, resolveId } from '../print/registry.ts';
import type { PrintDesign } from '../print/schema.ts';
import type { Binding } from '../print/schema-base.ts';
import type { PaperDesign, PaperKind } from './paper.ts';

const FACES = ['front', 'back', 'solo'] as const;

/**
 * The slots of the print design a ticket resolves to (its `paper.design`, else the kind's default
 * at the sheet size), parts expanded, with their own bindings. The org's slot edits bind to these.
 */
export function designSlots(
  design: PaperDesign,
  kind: PaperKind,
  designs: readonly PrintDesign[] = PRINT_DESIGNS,
): { id: string; bind?: Binding }[] {
  const id = design.design ? resolveId(design.design, designs) : undefined;
  const found =
    (id ? designs.find((d) => d.id === id) : undefined) ??
    defaultDesign(kind, design.size, designs);
  if (!found) return [];
  const { parts } = printContext();
  const out: { id: string; bind?: Binding }[] = [];
  for (const face of FACES) {
    const frame = frameFor(found, design.size, face);
    if (!frame) continue;
    for (const { slot } of placeSlots(frame, layoutPage(design.size), parts).placed)
      out.push({ id: slot.id, bind: 'bind' in slot ? slot.bind : undefined });
  }
  return out;
}
