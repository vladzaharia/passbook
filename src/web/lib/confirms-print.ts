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
