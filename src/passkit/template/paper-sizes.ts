/** The physical sizes a ticket prints at: spec table, Code 128 rule and the home sheets for cards. */
import { PRINT_CODE_C128_MODULES } from '../../shared/print-code-layout.ts';

/** US sizes first, then cards and strips, then the A sizes. The order is the order every list shows. */
export const PAPER_SIZES = [
  'letter',
  'legal',
  'tabloid',
  'ledger',
  'half-letter',
  'third-letter',
  'postcard',
  'cr80',
  'cr80p',
  'stub',
  'atb',
  'a4',
  'half',
  'a6',
  'dl',
] as const;
export type PaperSize = (typeof PAPER_SIZES)[number];

/** How a size lays the ticket out: full page with "before you go", half sheet, one-row strip, card with two faces. */
export type PaperLayout = 'page' | 'half' | 'strip' | 'card';

/** The narrowest module a 203 dpi thermal head prints (2 dots). */
export const CODE128_MODULE_MM = 0.254;

export type PaperStock = 'paper' | 'card';

export interface PaperSpec {
  label: string;
  layout: PaperLayout;
  /** What the printed thing is called: card stock reads Card, everything else Paper. */
  stock: PaperStock;
  widthMm: number;
  heightMm: number;
  /** The QR symbol's side, without its quiet zone. At least 30 mm everywhere. */
  qrMm: number;
  /** Code 128 width in mm, with 0.2 mm or wider bars. */
  barMm: number;
}

/** Smallest Code 128 width that keeps every module at 0.254 mm (2 dots at 203 dpi): 387 modules, 98.3 mm. */
export const CODE128_MIN_MM = Math.ceil(PRINT_CODE_C128_MODULES * CODE128_MODULE_MM);

/**
 * Page sizes in mm. `half` is a half sheet, landscape; `cr80` and `cr80p` are ISO/IEC 7810 ID-1
 * cards. `stub` is 2 x 5.5 in ticket stock (QR beside the text, a stacked 30 mm QR does not fit).
 * `atb` is the IATA ATB boarding-pass document, exactly 7.375 x 3.25 in (187.325 x 82.55 mm,
 * Resolution 722e section 6.6.1). It stays 7.375 in, not the 8 in thermal stock: on 8 in stock a
 * shorter page just advances to the next gap, a longer one would spill onto the next ticket. `dl` is
 * the one-third-A4 insert (99 x 210 mm); `third-letter` is its US counterpart (a #10 envelope insert) and `postcard` the US counterpart of A6. `barMm` is 0 where Code 128 does not fit at `CODE128_MIN_MM`.
 */
export const PAPER_SPECS: Record<PaperSize, PaperSpec> = {
  a4: {
    label: 'A4',
    layout: 'page',
    stock: 'paper',
    widthMm: 210,
    heightMm: 297,
    qrMm: 45,
    barMm: 100,
  },
  letter: {
    label: 'Letter',
    layout: 'page',
    stock: 'paper',
    widthMm: 215.9,
    heightMm: 279.4,
    qrMm: 45,
    barMm: 100,
  },
  legal: {
    label: 'Legal',
    layout: 'page',
    stock: 'paper',
    widthMm: 215.9,
    heightMm: 355.6,
    qrMm: 45,
    barMm: 100,
  },
  tabloid: {
    label: 'Tabloid',
    layout: 'page',
    stock: 'paper',
    widthMm: 279.4,
    heightMm: 431.8,
    qrMm: 45,
    barMm: 100,
  },
  ledger: {
    label: 'Ledger',
    layout: 'page',
    stock: 'paper',
    widthMm: 431.8,
    heightMm: 279.4,
    qrMm: 45,
    barMm: 100,
  },
  'third-letter': {
    label: 'Letter slip',
    layout: 'strip',
    stock: 'paper',
    widthMm: 215.9,
    heightMm: 93.1,
    qrMm: 36,
    barMm: 0,
  },
  postcard: {
    label: 'Postcard 4 x 6',
    layout: 'strip',
    stock: 'paper',
    widthMm: 152.4,
    heightMm: 101.6,
    qrMm: 34,
    barMm: 0,
  },
  half: {
    label: 'Half sheet',
    layout: 'half',
    stock: 'paper',
    widthMm: 210,
    heightMm: 148,
    qrMm: 38,
    barMm: 0,
  },
  cr80: {
    label: 'Card, landscape',
    layout: 'card',
    stock: 'card',
    widthMm: 85.6,
    heightMm: 54,
    qrMm: 30,
    barMm: 0,
  },
  cr80p: {
    label: 'Card, portrait',
    layout: 'card',
    stock: 'card',
    widthMm: 54,
    heightMm: 85.6,
    qrMm: 30,
    barMm: 0,
  },
  stub: {
    label: 'Ticket stub',
    layout: 'strip',
    stock: 'paper',
    widthMm: 139.7,
    heightMm: 50.8,
    qrMm: 30,
    barMm: 0,
  },
  atb: {
    label: 'Boarding pass',
    layout: 'strip',
    stock: 'paper',
    widthMm: 187.325,
    heightMm: 82.55,
    qrMm: 32,
    barMm: 0,
  },
  a6: {
    label: 'A6 postcard',
    layout: 'strip',
    stock: 'paper',
    widthMm: 148,
    heightMm: 105,
    qrMm: 34,
    barMm: 0,
  },
  dl: {
    label: 'DL insert',
    layout: 'strip',
    stock: 'paper',
    widthMm: 210,
    heightMm: 99,
    qrMm: 36,
    barMm: 0,
  },
  'half-letter': {
    label: 'Half letter',
    layout: 'half',
    stock: 'paper',
    widthMm: 215.9,
    heightMm: 139.7,
    qrMm: 38,
    barMm: 0,
  },
};

/** Code 128 fits this size. */
export const supportsCode128 = (size: PaperSize): boolean =>
  PAPER_SPECS[size].barMm >= CODE128_MIN_MM;

/** Cards and strips can print on a home sheet, with cut marks. */
export const PAPER_SHEETS = ['letter', 'legal', 'a4'] as const;
export type PaperSheet = (typeof PAPER_SHEETS)[number];

/** Card and strip sizes take a home sheet; pages and half sheets already print on one. */
export const sheetApplies = (size: PaperSize): boolean =>
  PAPER_SPECS[size].layout === 'card' || PAPER_SPECS[size].layout === 'strip';

/** The clear side margin a home sheet keeps for cut marks (mark gap 1.5 mm + mark 4 mm). */
export const SHEET_MARGIN_MM = 5.5;

/**
 * The card or strip, with a cut-mark margin on both sides, fits the sheet's width: a Letter slip
 * (215.9 mm) and a DL insert (210 mm) go on no home sheet and print at their own size.
 */
export const sheetFits = (size: PaperSize, sheet: PaperSheet): boolean =>
  PAPER_SPECS[size].widthMm + 2 * SHEET_MARGIN_MM <= PAPER_SPECS[sheet].widthMm;

/** The sheet a design prints on: its home sheet when it has one, else its own size. */
export const pageSizeOf = (design: {
  size: PaperSize;
  sheet?: PaperSheet | undefined;
}): PaperSize => (design.sheet && sheetApplies(design.size) ? design.sheet : design.size);

export const stockOf = (size: PaperSize): PaperStock => PAPER_SPECS[size].stock;
