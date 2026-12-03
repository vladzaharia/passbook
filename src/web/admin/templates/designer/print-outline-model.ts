import { allowedKinds, blockCap, type RegionStock } from '@/passkit/print/blocks/regions.ts';
import {
  BLOCK_REGIONS,
  type Block,
  type BlockKind,
  type BlockRegion,
  MAX_BLOCKS_PER_PRINT,
  MAX_BLOCKS_PER_REGION,
  MAX_CODES_PER_FACE,
  MAX_IMAGES_PER_FACE,
} from '@/passkit/print/blocks/schema.ts';
import { frameFor, pageRect, placeSlots } from '@/passkit/print/frames.ts';
import { printContext } from '@/passkit/print/registry.ts';
import type { PrintDesign } from '@/passkit/print/schema.ts';
import { PAPER_SPECS, type PaperSize } from '@/passkit/template/paper-sizes.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';

export type FaceName = 'front' | 'back' | 'solo';
export type RegionFaceMap = Partial<Record<BlockRegion, FaceName>>;

const FACE_ORDER: readonly FaceName[] = ['front', 'back', 'solo'];

/** The faces the design draws regions on, front first. One face on solo designs and paper. */
export const facesOf = (regionFaces: RegionFaceMap): FaceName[] =>
  FACE_ORDER.filter((f) => Object.values(regionFaces).includes(f));

/** The regions a face draws, in the outline's order. Aliased and undrawn regions are absent. */
export const regionsOn = (regionFaces: RegionFaceMap, face: FaceName): BlockRegion[] =>
  BLOCK_REGIONS.filter((r) => regionFaces[r] === face);

/** The stock rule set a region follows, as the ops and the fitter read it. */
export function stockFor(size: PaperSize, face: FaceName): RegionStock {
  const layout = PAPER_SPECS[size].layout;
  if (layout === 'card') return `card-${face}` as RegionStock;
  return layout as RegionStock;
}

/** The region slot's own `allow` list on the face, from the registry; absent when it lists none. */
export function slotAllow(
  design: PrintDesign | undefined,
  size: PaperSize,
  face: FaceName,
  region: BlockRegion,
): readonly BlockKind[] | undefined {
  const frame = design ? frameFor(design, size, face) : undefined;
  if (!frame) return undefined;
  const { placed } = placeSlots(frame, pageRect(size), printContext().parts);
  for (const { slot } of placed)
    if (slot.type === 'region' && slot.region === region) return slot.allow;
  return undefined;
}

/** What a region admits: the stock's table narrowed by the slot's own list (the ops check only the table). */
export function admits(
  region: BlockRegion,
  stock: RegionStock,
  allow: readonly BlockKind[] | undefined,
): BlockKind[] {
  // The ops treat a solo card as `card-solo` and any non-solo as the page rule set.
  const table = allowedKinds(region, stock === 'card-solo' ? 'card-solo' : stock);
  return allow ? table.filter((k) => allow.includes(k)) : table;
}

export interface AddFacts {
  regionBlocks: number;
  printBlocks: number;
  region: BlockRegion;
  stock: RegionStock;
  /** Blocks on every region of the face, for the one-code and two-image limits. */
  face: readonly Block[];
}

/** Why a kind cannot be added now, or undefined when it can. */
export function addReason(kind: BlockKind, f: AddFacts): string | undefined {
  if (f.regionBlocks >= Math.min(MAX_BLOCKS_PER_REGION, blockCap(f.region, f.stock)))
    return f.stock === 'card-front' ? COPY.why.frontFull : COPY.why.regionFull;
  if (f.printBlocks >= MAX_BLOCKS_PER_PRINT) return COPY.why.printFull;
  if (kind === 'code' && f.face.filter((b) => b.kind === 'code').length >= MAX_CODES_PER_FACE)
    return COPY.why.oneCode;
  if (kind === 'image' && f.face.filter((b) => b.kind === 'image').length >= MAX_IMAGES_PER_FACE)
    return COPY.why.twoImages;
  return undefined;
}

/** The body a new block starts with: valid as it stands, edited after. */
export const NEW_BLOCK: Record<BlockKind, Record<string, unknown>> = {
  heading: { kind: 'heading', text: 'Heading' },
  note: { kind: 'note', text: 'Note' },
  field: { kind: 'field', label: 'Label', text: 'Value' },
  divider: { kind: 'divider' },
  spacer: { kind: 'spacer' },
  list: { kind: 'list', lines: ['Item'] },
  chips: { kind: 'chips', items: ['Chip'] },
  columns: {
    kind: 'columns',
    pairs: [
      { label: 'Label', text: 'Value' },
      { label: 'Label', text: 'Value' },
    ],
  },
  terms: { kind: 'terms' },
  logo: { kind: 'logo' },
  image: { kind: 'image', slot: 'print-image-1' },
  code: { kind: 'code', link: 'org-site' },
};

const clip = (s: string, n = 48) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** One line of what a block holds. */
export function summaryOf(b: Block): string {
  switch (b.kind) {
    case 'heading':
      return clip(b.text);
    case 'note':
      return clip(b.title ? `${b.title}: ${b.text}` : b.text);
    case 'field':
      return clip(`${b.label}: ${b.text}`);
    case 'list':
      return clip(b.role ? COPY.listRoles[b.role] : (b.lines ?? []).join(', '));
    case 'chips':
      return clip(b.items.join(', '));
    case 'columns':
      return b.pairs ? clip(b.pairs.map((p) => p.label).join(', ')) : COPY.sourceFields;
    case 'terms':
      return b.text ? clip(b.text) : '';
    case 'image':
      return b.slot.replace('print-image-', '#');
    case 'code':
      return COPY.codeLink;
    default:
      return '';
  }
}

/** Ids present in a paper block's stored regions, for finding the block an add created. */
export function storedIds(paper: unknown): Set<string> {
  const regions = ((paper as { blocks?: { regions?: Record<string, { blocks: Block[] }> } })?.blocks
    ?.regions ?? {}) as Record<string, { blocks: Block[] } | undefined>;
  return new Set(Object.values(regions).flatMap((l) => (l?.blocks ?? []).map((b) => b.id)));
}
