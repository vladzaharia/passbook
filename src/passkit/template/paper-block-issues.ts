/** Checks of `paper.blocks` (print designs 03 3.4, 3.8): a region the design has, text paper may print, no credential. */
import { linkIssues } from '../print/blocks/code-link.ts';
import { blockTexts } from '../print/blocks/kinds.ts';
import type { Block, BlockRegion } from '../print/blocks/schema.ts';
import { fieldKeysOf, textProblem } from '../print/blocks/scope.ts';
import { facesOf, pageRect, placeSlots } from '../print/frames.ts';
import { drawnRegions } from '../print/region-decl.ts';
import { printContext } from '../print/registry.ts';
import type { PrintDesign } from '../print/schema.ts';
import { fitIssues } from './paper-block-fit-issues.ts';
import { kindIssues } from './paper-block-kinds-issues.ts';
import { blockListsOf } from './paper-blocks.ts';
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
  knownFields?: ReadonlySet<string> | undefined;
  printedFields?: number | undefined;
}

/** Roles read from a pass field of the same name; without it the list is empty. */
const FIELD_ROLES = new Set(['sessions', 'stops', 'items']);

function bindIssues(c: BlockCheck, b: Block, path: string): void {
  const unbound = (why: string) => c.error('PAPER_BLOCK_BIND', why, path, { name: b.id });
  if (b.kind === 'columns' && b.source === 'fields' && !c.printedFields)
    unbound('Columns from fields needs fields in the print settings.');
  if (b.kind === 'list' && b.role === 'extras' && !c.printedFields)
    unbound('This list needs fields in the print settings.');
  if (
    b.kind === 'list' &&
    b.role &&
    FIELD_ROLES.has(b.role) &&
    c.knownFields &&
    !c.knownFields.has(b.role)
  )
    unbound(`The pass has no ${b.role} field.`);
  if (!c.knownFields) return;
  for (const { text } of blockTexts(b))
    for (const key of fieldKeysOf(text))
      if (!c.knownFields.has(key)) unbound(`The template has no field "${key}".`);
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

export function blockIssues(check: BlockCheck, design: PrintDesign | undefined): void {
  let failed = false;
  const c: BlockCheck = {
    ...check,
    error: (...a) => {
      failed = true;
      check.error(...a);
    },
  };
  const { blocks, back } = c.extras;
  if (!blocks) return;
  if (back !== undefined)
    c.error('PAPER_KEY', 'blocks replaces back; use one of them.', 'paper.blocks');
  kindIssues(c, design, blocks.regions);
  const regions = design ? regionsOf(design) : undefined;
  for (const [region, list] of Object.entries(blocks.regions) as [
    BlockRegion,
    typeof blocks.regions.details,
  ][]) {
    if (!list) continue;
    // A stored list for a region the design does not draw is kept, not printed (03 3.8); the
    // blocks of the regions it draws are the ones that count.
    if (regions && !regions.has(region))
      c.warn(
        'PAPER_BLOCK_REGION',
        'The design does not draw this region; its blocks are kept, not printed.',
        `paper.blocks.regions.${region}`,
        { name: region },
      );
    for (const [i, b] of list.blocks.entries()) {
      const path = `paper.blocks.regions.${region}.blocks.${i}`;
      bindIssues(c, b, path);
      linkIssues(c, b, path);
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
  // A list the checks above refuse is not laid out: its drops are already named.
  if (!failed) fitIssues(c, design, blockListsOf(c.extras));
}
