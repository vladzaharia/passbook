/** Checks of `paper.blocks` (print designs 03 3.4, 3.8): a region the design has, text paper may print, no credential. */
import { type BlockRegion, MAX_KEEP } from '../print/blocks/schema.ts';
import { fieldKeysOf, textProblem } from '../print/blocks/scope.ts';
import { facesOf, pageRect, placeSlots } from '../print/frames.ts';
import { drawnRegions } from '../print/region-decl.ts';
import { printContext } from '../print/registry.ts';
import type { PrintDesign } from '../print/schema.ts';
import type { PaperExtras } from './paper-extras.ts';

type Report = (
  code: string,
  message: string,
  path: string,
  params?: Record<string, string>,
) => void;

interface BlockCheck {
  extras: PaperExtras;
  error: Report;
  fieldCarries: (key: string) => 'scan' | 'lookup' | 'barcode' | undefined;
}

/** The regions a design draws, parts expanded, aliases followed, `none` left out. */
function regionsOf(design: PrintDesign): Set<BlockRegion> {
  const { parts } = printContext();
  const out = new Set<BlockRegion>();
  for (const { frame, size } of facesOf(design))
    for (const r of drawnRegions(placeSlots(frame, pageRect(size), parts).placed, frame))
      out.add(r);
  return out;
}

export function blockIssues(c: BlockCheck, design: PrintDesign | undefined): void {
  const { blocks, back } = c.extras;
  if (!blocks) return;
  if (back !== undefined)
    c.error('PAPER_KEY', 'blocks replaces back; use one of them.', 'paper.blocks');
  const keeps = Object.values(blocks.regions).flatMap((l) =>
    (l?.blocks ?? []).filter((b) => b.keep),
  );
  if (keeps.length > MAX_KEEP)
    c.error('PAPER_BLOCK_KEEP', 'Too many blocks are kept.', 'paper.blocks', {
      name: String(MAX_KEEP),
    });
  const regions = design ? regionsOf(design) : undefined;
  for (const [region, list] of Object.entries(blocks.regions) as [
    BlockRegion,
    typeof blocks.regions.details,
  ][]) {
    if (!list) continue;
    if (!regions?.has(region))
      c.error('PAPER_BLOCK', 'The design has no such region.', `paper.blocks.regions.${region}`, {
        name: region,
      });
    for (const [i, b] of list.blocks.entries()) {
      const path = `paper.blocks.regions.${region}.blocks.${i}`;
      if (b.kind === 'divider') continue;
      const problem = textProblem(b.text);
      if (problem) c.error('PAPER_BLOCK_BIND', problem, `${path}.text`, { name: b.id });
      for (const key of fieldKeysOf(b.text)) {
        const carries = c.fieldCarries(key);
        if (carries === 'scan')
          c.error('PAPER_SCAN_CODE', 'This field carries the scan code.', `${path}.text`);
        else if (carries)
          c.error('PAPER_LOOKUP_FIELD', 'This field carries a door credential.', `${path}.text`);
      }
    }
  }
}
