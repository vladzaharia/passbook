/** Save-time checks of the media kinds in `paper.blocks` (03 3.3, 3.6): where a kind may sit, which art exists, which link a code takes. */
import { CODE_FIELD_LINKS } from '../print/blocks/code-link.ts';
import { MAX_CODES_PER_FACE, MAX_IMAGES_PER_FACE, MAX_KEEP } from '../print/blocks/limits.ts';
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
  orgSite?: string | null | undefined;
  error: Report;
  warn: Report;
}

interface RegionOn {
  region: BlockRegion;
  stock: RegionStock;
  allow?: readonly string[];
}

/** The region slots each face of this size declares, parts expanded. */
function facesAt(design: PrintDesign, size: PaperSize): RegionOn[][] {
  const { parts } = printContext();
  const out: RegionOn[][] = [];
  for (const { format, size: at, face, frame } of facesOf(design)) {
    if (at !== size) continue;
    const slots = [
      ...(frame.slots ?? []),
      ...(frame.parts ?? []).flatMap((u) => parts.get(u.part)?.slots ?? []),
    ];
    const on: RegionOn[] = [];
    for (const sl of slots)
      if (sl.type === 'region')
        on.push({
          region: sl.region,
          stock: regionStock(format, face),
          ...(sl.allow ? { allow: sl.allow } : {}),
        });
    out.push(on);
  }
  return out;
}

type Lists = Partial<Record<BlockRegion, { blocks: readonly Block[] } | undefined>>;

/** Per-face caps and where each kind may sit; the slot's own `allow` counts (03 3.6, 3.9). */
export function kindIssues(c: KindCheck, design: PrintDesign | undefined, lists: Lists): void {
  const faces = design ? facesAt(design, c.size) : [];
  const where = (region: BlockRegion, i: number) => `paper.blocks.regions.${region}.blocks.${i}`;
  for (const [region, list] of Object.entries(lists) as [BlockRegion, Lists[BlockRegion]][]) {
    for (const [i, b] of (list?.blocks ?? []).entries()) {
      const at = where(region, i);
      const holders = faces.flatMap((f) => f.filter((r) => r.region === region));
      const takes = holders.some(
        (r) =>
          allowedKinds(r.region, r.stock).includes(b.kind) && (r.allow?.includes(b.kind) ?? true),
      );
      if (holders.length > 0 && !takes) {
        if (b.kind === 'code')
          c.error('PAPER_BLOCK_CODE', 'A code does not go on this face.', at, { name: b.id });
        else c.warn('PAPER_BLOCK_REGION', 'This region takes no such block.', at, { name: b.id });
      }
      if (b.kind === 'code' && b.link !== 'org-site' && !CODE_FIELD_LINKS)
        c.error('PAPER_BLOCK_CODE', 'A code links to the org site only.', `${at}.link`, {
          name: b.id,
        });
      if (b.kind === 'code' && b.link === 'org-site' && c.orgSite === null) {
        if (b.keep)
          c.error('PAPER_BLOCK_KEEP', 'Kept code has no org site to link to.', at, { name: b.id });
        else
          c.warn('PAPER_BLOCK_CODE', 'The org has no site; this code prints blank.', at, {
            name: b.id,
          });
      }
      if (b.kind === 'image' && c.images && !c.images.includes(b.slot))
        c.warn('PAPER_BLOCK_IMAGE', 'The template has no such image.', `${at}.slot`, {
          name: b.slot,
        });
    }
  }
  const capped = new Set<string>();
  for (const face of faces) {
    const n = { code: 0, image: 0, keep: 0 };
    for (const region of new Set(face.map((r) => r.region)))
      for (const [i, b] of (lists[region]?.blocks ?? []).entries()) {
        const at = where(region, i);
        const over = (code: string, message: string, params?: Record<string, string>) => {
          if (capped.has(`${code}:${at}`)) return;
          capped.add(`${code}:${at}`);
          c.error(code, message, at, params ?? { name: b.id });
        };
        if (b.kind === 'code' && ++n.code > MAX_CODES_PER_FACE)
          over('PAPER_BLOCK_CODE', 'A face takes one code.');
        if (b.kind === 'image' && ++n.image > MAX_IMAGES_PER_FACE)
          over('PAPER_BLOCK', 'A face takes two images.');
        if (b.keep && ++n.keep > MAX_KEEP)
          over('PAPER_BLOCK', `A face keeps ${MAX_KEEP} blocks at most.`);
      }
  }
}
