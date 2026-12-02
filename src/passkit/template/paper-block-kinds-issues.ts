/** Save-time checks of the media kinds in `paper.blocks` (03 3.3, 3.6): where a kind may sit, which art exists, which link a code takes. */
import { allowedKinds, type RegionStock, regionStock } from '../print/blocks/regions.ts';
import type { Block, BlockRegion } from '../print/blocks/schema.ts';
import { facesOf } from '../print/frames.ts';
import { printContext } from '../print/registry.ts';
import type { PrintDesign } from '../print/schema.ts';
import type { PaperSize } from './paper-sizes.ts';

type Report = (
  code: string,
  message: string,
  path: string,
  params?: Record<string, string>,
) => void;

export interface KindCheck {
  size: PaperSize;
  images?: readonly string[];
  error: Report;
  warn: Report;
}

/** The stocks on which the design declares this region at this size. */
function stocksOf(design: PrintDesign, size: PaperSize, region: BlockRegion): Set<RegionStock> {
  const { parts } = printContext();
  const out = new Set<RegionStock>();
  for (const { format, size: at, face, frame } of facesOf(design)) {
    if (at !== size) continue;
    const slots = [
      ...(frame.slots ?? []),
      ...(frame.parts ?? []).flatMap((u) => parts.get(u.part)?.slots ?? []),
    ];
    if (slots.some((s) => s.type === 'region' && s.region === region))
      out.add(regionStock(format, face));
  }
  return out;
}

export function kindIssues(
  c: KindCheck,
  design: PrintDesign | undefined,
  region: BlockRegion,
  list: readonly Block[],
  path: string,
): void {
  const stocks = design ? stocksOf(design, c.size, region) : new Set<RegionStock>();
  let codes = 0;
  for (const [i, b] of list.entries()) {
    const at = `${path}.${i}`;
    if (stocks.size > 0 && ![...stocks].some((s) => allowedKinds(region, s).includes(b.kind))) {
      if (b.kind === 'code')
        c.error('PAPER_BLOCK_CODE', 'A code does not go on this face.', at, { name: b.id });
      else c.warn('PAPER_BLOCK_REGION', 'This region takes no such block.', at, { name: b.id });
    }
    if (b.kind === 'code') {
      if (b.link !== 'org-site')
        c.error('PAPER_BLOCK_CODE', 'A code links to the org site only.', `${at}.link`, {
          name: b.id,
        });
      if (++codes > 1) c.error('PAPER_BLOCK_CODE', 'A region takes one code.', at, { name: b.id });
    }
    if (b.kind === 'image' && c.images && !c.images.includes(b.slot))
      c.warn('PAPER_BLOCK_IMAGE', 'The template has no such image.', `${at}.slot`, {
        name: b.slot,
      });
  }
}
