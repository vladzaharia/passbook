/** Shared types and stock facts for `checkDesign` (01 2.7, 02 1.3 to 1.8). */
import { PRINT_CODE_C128_MODULES } from '../../shared/print-code-layout.ts';
import type { Rect } from './box.ts';
import type { FaceRef, Placed } from './frames.ts';
import type { PrintDesign } from './schema.ts';
import { isCard, type PrintFormat } from './schema-base.ts';

export interface PrintIssue {
  /** Stable code. */
  code: string;
  /** `design/size/face/slot`, or `design/format/face/slot` for checks that do not depend on size. */
  at: string;
  detail: string;
  /** Absent means an error (it fails the design); `'warning'` never does. Consumers filter on `severity !== 'warning'`. */
  severity?: 'warning';
}

export type StockClass = 'card' | 'strip' | 'half' | 'page';

export const stockClass = (format: PrintFormat): StockClass =>
  isCard(format) ? 'card' : (format as StockClass);

/** One face laid out at one size. */
export interface PlacedFace {
  design: PrintDesign;
  ref: FaceRef;
  page: Rect;
  placed: Placed[];
  stock: StockClass;
}

export const at = (face: PlacedFace, slot?: string): string =>
  [face.design.id, face.ref.size, face.ref.face, slot].filter(Boolean).join('/');

/** One 300 dpi dot, in mm. */
export const DOT_MM = 25.4 / 300;
/** The print code (`P` + 26 base32) needs a version 2 QR at level M. */
export const QR_MODULES = 25;
export const QR_QUIET = 4;
/** Code 128 of the print code: modules, quiet zone per side in modules, and the floor in dots and mm. */
export const C128_MODULES = PRINT_CODE_C128_MODULES;
export const C128_QUIET = 10;
export const C128_DOTS = 3;
export const C128_MIN_H_MM = 8;
/** The paper floor for a door QR symbol. */
export const PAPER_SYMBOL_MM = 30;

/** Dots per module for the door QR (02 1.4). */
export const doorDots = (stock: StockClass, twoSided: boolean): number =>
  stock === 'card' ? (twoSided ? 12 : 10) : stock === 'page' ? 19 : 15;

export const SAFE_MARGIN_MM: Record<StockClass, number> = { card: 3, strip: 4, half: 8, page: 12 };

/** 25 × 13 mm on the hanging edge (02 1.8). */
export const PUNCH_KEEP_OUT: Record<'card-landscape' | 'card-portrait', Rect> = {
  'card-landscape': { x: 30.3, y: 0, w: 25, h: 13 },
  'card-portrait': { x: 14.5, y: 0, w: 25, h: 13 },
};

/** The step range each stock allows, and the text floor. */
export const TEXT_RANGE: Record<StockClass, { min: number; max: number }> = {
  card: { min: 6, max: 42 },
  strip: { min: 7, max: 60 },
  half: { min: 7, max: 140 },
  page: { min: 7, max: 140 },
};
/**
 * The typed code's floor per stock: it never sets smaller. Paper is 9 pt (02 1.4: "10 to 11 pt", floor
 * 9 pt) and sets in half points; a card keeps 8 pt on the scale steps.
 */
export const TYPED_PT: Record<StockClass, number> = { card: 8, strip: 9, half: 9, page: 9 };
/** The step a paper typed code walks down by, from its slot size to the floor. */
export const TYPED_PAPER_STEP = 0.5;
/** The permit zone may reach 200 pt on a half sheet. */
export const HERO_ZONE_ROLE = 'permitZone';
export const HERO_ZONE_MAX = 200;

/** The copy key of the "at print" label a snapshot state needs. */
export const AT_PRINT = 'at-print';
