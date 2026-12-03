import { MAX_KEEP } from '@/passkit/print/blocks/limits.ts';
import type { RegionStock } from '@/passkit/print/blocks/regions.ts';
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
import { PAPER_SPECS, type PaperSize } from '@/passkit/template/paper-sizes.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';

export type FaceName = 'front' | 'back' | 'solo';
export type RegionFaceMap = Partial<Record<BlockRegion, FaceName>>;

const FACE_ORDER: readonly FaceName[] = ['front', 'back', 'solo'];

/** The faces the design draws regions on, front first. One face on solo designs and paper. */
export const facesOf = (regionFaces: RegionFaceMap): FaceName[] =>
  FACE_ORDER.filter((f) => Object.values(regionFaces).includes(f));

/** The outline's order (03 5.2 item 5): Top, Details, Stub, Info, Small print, Cut-out card. */
export const OUTLINE_ORDER: readonly BlockRegion[] = [
  'lead',
  'details',
  'stub',
  'info',
  'foot',
  'cutout',
];

/** The regions a face draws, in the outline's order. Undrawn regions are absent. */
export const regionsOn = (regionFaces: RegionFaceMap, face: FaceName): BlockRegion[] =>
  OUTLINE_ORDER.filter((r) => regionFaces[r] === face);

/** The stock rule set a region follows, as the ops and the fitter read it. */
export function stockFor(size: PaperSize, face: FaceName): RegionStock {
  const layout = PAPER_SPECS[size].layout;
  if (layout === 'card') return `card-${face}` as RegionStock;
  return layout as RegionStock;
}

/** What the design detail says each drawn region takes on its face. */
export type RegionRuleMap = Partial<Record<BlockRegion, { allow: BlockKind[]; cap: number }>>;

export interface AddFacts {
  regionBlocks: number;
  /** The region's block cap from the design. */
  cap: number;
  printBlocks: number;
  region: BlockRegion;
  stock: RegionStock;
  /** Blocks on every region of the face, for the one-code and two-image limits. */
  face: readonly Block[];
}

/** Why a kind cannot be added now, or undefined when it can. */
export function addReason(kind: BlockKind, f: AddFacts): string | undefined {
  if (f.regionBlocks >= Math.min(MAX_BLOCKS_PER_REGION, f.cap))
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

/** The ids of every block the outline shows, in region order: what an op's new block is told from. */
export const idsOf = (views: Partial<Record<BlockRegion, { blocks: readonly Block[] }>>) =>
  new Set(BLOCK_REGIONS.flatMap((r) => (views[r]?.blocks ?? []).map((b) => b.id)));

const TAGS = new Set(['id', 'from', 'fromHash', 'base']);
const bodyOf = (b: Block) =>
  JSON.stringify(
    Object.entries(b)
      .filter(([k]) => !TAGS.has(k))
      .sort(([x], [y]) => (x < y ? -1 : 1)),
  );

/** A design block changed from the design's version. */
export const differs = (b: Block, base: Block | undefined) => !!base && bodyOf(b) !== bodyOf(base);

/** What the region's `Use the design's` discards: own blocks and edited copies. */
export const discardedBy = (blocks: readonly Block[], baseline: readonly Block[]) =>
  blocks.filter((b) => {
    const base = b.from ? baseline.find((x) => x.id === b.from) : undefined;
    return !b.from || !base || differs(b, base);
  });

/** The `paper-block-set` patch that returns a block to the design's version. */
export function resetPatch(b: Block, base: Block): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(b), ...Object.keys(base)]))
    if (!TAGS.has(k) && k !== 'kind') patch[k] = (base as Record<string, unknown>)[k] ?? null;
  return patch;
}

/** Whether Keep can turn on: the op counts kept blocks per face. */
export const keepFull = (face: readonly Block[]) => face.filter((b) => b.keep).length >= MAX_KEEP;

/** The block as a name: its kind and what it holds. */
export const nameOf = (b: Block) => {
  const s = summaryOf(b);
  return s ? `${COPY.addKind[b.kind]}, ${s}` : COPY.addKind[b.kind];
};

/** Why a removed design block cannot come back now: its kind, then the caps its kind meets. */
export const restoreReason = (b: Block, kinds: readonly BlockKind[], f: AddFacts) =>
  kinds.includes(b.kind) ? addReason(b.kind, f) : COPY.why.kindNo;
