import { PRINT_DESIGNER_COPY } from '@/shared/copy/print-designer.ts';
import type { ConfirmCopy } from './confirms.ts';

/** Resetting a print region discards what it holds now, blocks moved in included. */
export function resetRegionConfirm(region: string, discarded: readonly string[]): ConfirmCopy {
  const lead = discarded.length
    ? `${PRINT_DESIGNER_COPY.resetLead} ${discarded.map((d) => d.replace(/\.+$/, '')).join('; ')}.`
    : PRINT_DESIGNER_COPY.resetNone;
  return {
    title: PRINT_DESIGNER_COPY.resetTitle(region),
    confirmLabel: PRINT_DESIGNER_COPY.useDesign,
    description: `${lead} ${PRINT_DESIGNER_COPY.resetFrom}`,
    typed: false,
  };
}

/** What a design change keeps, rebuilds and drops (03 3.7); the server applies the same rule on save. */
export function changeDesignConfirm(facts: {
  kept: number;
  rebuilt: number;
  removed: number;
  slotEdits: number;
  options: number;
}): ConfirmCopy {
  const C = PRINT_DESIGNER_COPY;
  const lines = [
    facts.kept > 0 ? C.switchKept(facts.kept) : '',
    facts.rebuilt > 0 ? C.switchRebuilt(facts.rebuilt) : '',
    facts.removed > 0 ? C.switchRemoved : '',
    facts.slotEdits + facts.options > 0 ? C.switchDropped(facts.slotEdits, facts.options) : '',
    facts.kept > 0 ? C.switchOff : '',
  ].filter(Boolean);
  return {
    title: C.switchTitle,
    confirmLabel: C.switchConfirm,
    description: lines.join(' '),
    typed: false,
  };
}
