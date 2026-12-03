import { PRINT_DESIGNER_COPY } from '@/shared/copy/print-designer.ts';
import type { SwitchSummary } from '@/shared/designer-ops/paper-switch.ts';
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

/** What a design change keeps, rebuilds and drops (03 3.7); the numbers come from the rule the server applies on save. */
export function changeDesignConfirm(
  facts: SwitchSummary & { slotEdits: number; options: number },
): ConfirmCopy {
  const C = PRINT_DESIGNER_COPY;
  const lines = [
    [
      facts.kept > 0 ? C.switchKept(facts.kept) : '',
      facts.rebuilt > 0 ? C.switchRebuilt(facts.rebuilt) : '',
    ]
      .filter(Boolean)
      .join(' '),
    facts.noPlace > 0 ? C.switchNoPlace(facts.noPlace) : '',
    facts.slotEdits + facts.options > 0 ? C.switchDropped(facts.slotEdits, facts.options) : '',
  ].filter(Boolean);
  return {
    title: C.switchTitle,
    confirmLabel: C.switchConfirm,
    description: lines.join(' '),
    typed: false,
  };
}
