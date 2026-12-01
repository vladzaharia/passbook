import { PRINT_DESIGNS } from '@/generated/print-designs.ts';
import { resolveId } from '@/passkit/print/registry.ts';
import type { PrintDesign } from '@/passkit/print/schema.ts';
import { hasClaimCode } from '@/passkit/template/paper-design-issues.ts';
import { type PaperKind, STAFF_ONLY_KINDS } from '@/passkit/template/paper-schema.ts';

/** The design the registry holds under an id or a retired alias. */
export function designById(id: string | undefined): PrintDesign | undefined {
  const canonical = id ? resolveId(id, PRINT_DESIGNS) : undefined;
  return canonical ? PRINT_DESIGNS.find((d) => d.id === canonical) : undefined;
}

/**
 * Whether the `Add to phone code` switch shows (01 4.3): a holder-printable kind, and a design
 * that draws a claim code. A staff-only print never offers it; neither does a design without one.
 */
export function addSwitchShows({
  kind,
  holder,
  design,
}: {
  kind: PaperKind;
  /** `paper.holder`; false makes the print staff-only. */
  holder: boolean;
  design: PrintDesign | undefined;
}): boolean {
  return !STAFF_ONLY_KINDS.has(kind) && holder && design !== undefined && hasClaimCode(design);
}
