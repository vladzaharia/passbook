/** Checks of `paper.blocks` (print designs 03 3.4, 3.8): a region the design has, text paper may print, no credential. */
import { blockTexts } from '../print/blocks/kinds.ts';
import { type BlockRegion, MAX_KEEP } from '../print/blocks/schema.ts';
import { fieldKeysOf, textProblem } from '../print/blocks/scope.ts';
import { facesOf } from '../print/frames.ts';
import { printContext } from '../print/registry.ts';
import type { PrintDesign } from '../print/schema.ts';
import { kindIssues } from './paper-block-kinds-issues.ts';
import type { PaperExtras } from './paper-extras.ts';
import type { PaperSize } from './paper-sizes.ts';

type Report = (
  code: string,
  message: string,
  path: string,
  params?: Record<string, string>,
) => void;

interface BlockCheck {
  extras: PaperExtras;
  size: PaperSize;
  images?: readonly string[];
  error: Report;
  warn: Report;
  fieldCarries: (key: string) => 'scan' | 'lookup' | 'barcode' | undefined;
}

/** The regions a design draws, parts expanded. */
function regionsOf(design: PrintDesign): Set<BlockRegion> {
  const { parts } = printContext();
  const out = new Set<BlockRegion>();
  for (const { frame } of facesOf(design)) {
    const slots = [
      ...(frame.slots ?? []),
      ...(frame.parts ?? []).flatMap((u) => parts.get(u.part)?.slots ?? []),
    ];
    for (const s of slots) if (s.type === 'region') out.add(s.region);
  }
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
    kindIssues(c, design, region, list.blocks, `paper.blocks.regions.${region}.blocks`);
    for (const [i, b] of list.blocks.entries()) {
      const path = `paper.blocks.regions.${region}.blocks.${i}`;
      for (const { path: at, text } of blockTexts(b)) {
        const problem = textProblem(text);
        if (problem) c.error('PAPER_BLOCK_BIND', problem, `${path}.${at}`, { name: b.id });
        for (const key of fieldKeysOf(text)) {
          const carries = c.fieldCarries(key);
          if (carries === 'scan')
            c.error('PAPER_SCAN_CODE', 'This field carries the scan code.', `${path}.${at}`);
          else if (carries)
            c.error('PAPER_LOOKUP_FIELD', 'This field carries a door credential.', `${path}.${at}`);
        }
      }
    }
  }
}
