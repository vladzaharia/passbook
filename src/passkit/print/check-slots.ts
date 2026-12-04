/** Rules on slot options that hold in every ink: `ink` on decor only, `clear` on a full-width ruling only. */
import type { DesignContext } from './check.ts';
import type { PrintIssue } from './check-types.ts';
import { facesOf, type Placed, pageRect, placeSlots } from './frames.ts';
import { isFullRuling } from './motif-ruling.ts';
import type { PrintDesign } from './schema.ts';
import { INK_SLOTS } from './slot-rules.ts';

/** Every slot of every face, a part's too, whatever its ink. */
function allSlots(design: PrintDesign, ctx: DesignContext) {
  return facesOf(design).flatMap((ref) =>
    placeSlots(ref.frame, pageRect(ref.size), ctx.parts).placed.map((p: Placed) => ({
      slot: p.slot,
      at: `${design.id}/${ref.format}/${ref.size}/${ref.face}/${p.slot.id}`,
    })),
  );
}

/** Whether any slot, a part's included, draws in one ink only. */
export const hasInkSlots = (design: PrintDesign, ctx: DesignContext): boolean =>
  allSlots(design, ctx).some((s) => s.slot.ink !== undefined);

export function checkSlotOptions(design: PrintDesign, ctx: DesignContext): PrintIssue[] {
  const issues: PrintIssue[] = [];
  for (const { slot, at } of allSlots(design, ctx)) {
    if (slot.ink !== undefined && !INK_SLOTS.has(slot.type))
      issues.push({
        code: 'PRINT_SLOT_INK',
        at,
        detail: `a ${slot.type} slot cannot draw in one ink only`,
      });
    if (slot.type !== 'motif' || !slot.clear) continue;
    const data = ctx.motifData?.get(slot.motif);
    if (!slot.repeat || (data && !isFullRuling(data)))
      issues.push({
        code: 'PRINT_MOTIF_CLEAR',
        at,
        detail: 'clear needs a repeated motif of full-width horizontal lines',
      });
  }
  return issues;
}
