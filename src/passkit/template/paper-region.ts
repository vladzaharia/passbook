import type { PaperDesign } from './paper.ts';
import { type PaperSheet, sheetApplies, sheetFits } from './paper-sizes.ts';

/** The home sheet for an org's zone: Letter everywhere. A4 stays selectable and is never a default. */
export const regionSheet = (_timeZone: string | undefined): PaperSheet => 'letter';

/** A design with no `paper` block prints on Letter. A block's size stands. */
export function withRegionSize(design: PaperDesign, _timeZone: string | undefined): PaperDesign {
  return design.derived ? { ...design, size: 'letter' } : design;
}

/**
 * A holder prints at home: every card or strip size goes on Letter (or its explicit `paper.sheet`) at
 * true size with cut marks. A size that cannot keep the cut-mark margin on that sheet prints at its
 * own size. Staff print the exact page.
 */
export function forAudience(
  design: PaperDesign,
  audience: 'holder' | 'staff',
  timeZone: string | undefined,
): PaperDesign {
  const sized = withRegionSize(design, timeZone);
  if (audience === 'staff') {
    const { sheet: _sheet, ...exact } = sized;
    return exact;
  }
  const sheet = sized.sheet ?? regionSheet(timeZone);
  return sheetApplies(sized.size) && sheetFits(sized.size, sheet) ? { ...sized, sheet } : sized;
}
