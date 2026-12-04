import type { PrintDesign } from '@/passkit/print/schema.ts';
import { hasClaimCode } from '@/passkit/template/paper-design-issues.ts';
import { type PaperKind, STAFF_ONLY_KINDS } from '@/passkit/template/paper-schema.ts';

/**
 * Whether the `Add to phone code` switch shows (01 4.3): a holder-printable kind, and a design
 * that draws a claim code. A staff-only print never offers it; neither does a design without one.
 */
export function addSwitchShows({
  kind,
  holder,
  design,
  loading = false,
}: {
  kind: PaperKind;
  /** `paper.holder`; false makes the print staff-only. */
  holder: boolean;
  design: PrintDesign | undefined;
  /** The design is still loading: the switch holds its place, disabled. */
  loading?: boolean;
}): boolean {
  if (STAFF_ONLY_KINDS.has(kind) || !holder) return false;
  return loading || (design !== undefined && hasClaimCode(design));
}
