/**
 * Region policy (03 3.2, 3.5, 3.6): what each stock and face may declare for each of the six
 * regions, the block cap, the overflow chain and the kinds a region may allow. Data, not drawing:
 * the checks and the fitter (R2a) read the same tables.
 */
import type { Face } from '../schema.ts';
import { isCard, type PrintFormat } from '../schema-base.ts';
import { BLOCK_KINDS, BLOCK_REGIONS, type BlockKind, type BlockRegion } from './schema.ts';

export type RegionStock = 'card-front' | 'card-back' | 'card-solo' | 'strip' | 'half' | 'page';

export const regionStock = (format: PrintFormat, face: Face): RegionStock =>
  isCard(format) ? (`card-${face}` as RegionStock) : (format as RegionStock);

/**
 * What a frame must declare for a region: `box` (a region slot), `none`, `details` (an alias of
 * `details`), `perf` (boxes only when the frame has a perf slot, else `none`), `optional` (boxes or `none`).
 */
export type Cell = 'box' | 'none' | 'details' | 'perf' | 'optional';

// Strict reading of the 3.2 table: a "yes" cell must have boxes, a "none" cell must say none, an arrow cell must alias.
export const REGION_CELLS: Record<RegionStock, Record<BlockRegion, Cell>> = {
  'card-front': {
    lead: 'box',
    details: 'none',
    stub: 'none',
    info: 'none',
    foot: 'none',
    cutout: 'none',
  },
  'card-back': {
    lead: 'none',
    details: 'box',
    stub: 'details',
    info: 'box',
    foot: 'box',
    cutout: 'none',
  },
  'card-solo': {
    lead: 'box',
    details: 'box',
    stub: 'details',
    info: 'details',
    foot: 'box',
    cutout: 'none',
  },
  strip: {
    lead: 'box',
    details: 'box',
    stub: 'perf',
    info: 'details',
    foot: 'box',
    cutout: 'none',
  },
  half: { lead: 'box', details: 'box', stub: 'perf', info: 'box', foot: 'box', cutout: 'none' },
  page: {
    lead: 'box',
    details: 'box',
    stub: 'perf',
    info: 'box',
    foot: 'box',
    cutout: 'optional',
  },
};

export const MAX_REGION_BLOCKS = 8;
/** A card front's `lead` holds at most 3 blocks (owner, 2026-11-30). */
export const blockCap = (region: BlockRegion, stock: RegionStock): number =>
  region === 'lead' && stock === 'card-front' ? 3 : MAX_REGION_BLOCKS;

export type OverflowTarget = BlockRegion | 'drop';
const CHAIN: readonly OverflowTarget[] = ['lead', 'details', 'info', 'foot', 'drop'];

/** Where a region may overflow to: the engine's chain `lead → details → info → foot → drop`, `stub → details`, `cutout → drop`; a frame may skip ahead, never back. */
export function overflowTargets(region: BlockRegion): readonly OverflowTarget[] {
  if (region === 'cutout') return ['drop'];
  if (region === 'stub') return CHAIN.slice(1);
  return CHAIN.slice(CHAIN.indexOf(region) + 1);
}

/** The next step when a frame says nothing: the first target. */
export const defaultOverflow = (region: BlockRegion): OverflowTarget =>
  overflowTargets(region)[0] ?? 'drop';

/** Kinds a cut-out wallet card may hold; no code of any kind (one code per face). */
const CUTOUT_KINDS: ReadonlySet<string> = new Set([
  'heading',
  'note',
  'field',
  'columns',
  'logo',
  'divider',
]);
/** A secondary code never goes on a solo face or a strip (03 3.6). */
const NO_CODE: ReadonlySet<RegionStock> = new Set(['card-solo', 'strip']);

/** The kinds a region of this stock may allow. The one place kind rules live. */
export function allowedKinds(region: BlockRegion, stock: RegionStock): BlockKind[] {
  return BLOCK_KINDS.filter((k) => {
    if (region === 'cutout' && !CUTOUT_KINDS.has(k)) return false;
    if ((k as string) === 'code' && NO_CODE.has(stock)) return false;
    return true;
  });
}

/** Room a kind needs, in mm, as the region's `minW` and `minH` (03 3.5). Provisional: 03 names none; confirm against the wave 6 mockups. */
export const KIND_ROOM: Readonly<
  Record<string, { card: [number, number]; paper: [number, number] }>
> = {
  code: { card: [12, 12], paper: [14, 14] },
  image: { card: [20, 14], paper: [20, 14] },
};

/** Smallest region box, in mm. Provisional: 03 sets none; confirm against the wave 6 mockups (wristband tear tabs may need a lower `stub` floor). */
export const REGION_FLOOR_MM = { card: { w: 12, h: 5 }, paper: { w: 20, h: 8 } } as const;
/** 02 1.3: unrelated blocks sit at least 1.5 mm apart; 03 3.5 caps the gap at 12 mm. */
export const MIN_REGION_GAP_MM = 1.5;
export const MAX_REGION_GAP_MM = 12;
/** Blocks one print stores across all faces and regions (03 6.4). */
export const MAX_PRINT_BLOCKS = 24;
/** Every region geometry comparison (overlap, keep-out, clearance, margin) is exact to this, in mm. */
export const REGION_TOL_MM = 0.01;

export const REGION_ORDER: readonly BlockRegion[] = BLOCK_REGIONS;
