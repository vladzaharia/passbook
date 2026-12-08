/** Inputs and the per-face context of the layout engine (01 2.5). */
import type { PaperSize } from '../template/paper-sizes.ts';
import type { BindScope } from './blocks/bind.ts';
import type { BlockLists } from './blocks/schema.ts';
import type { FitEvent } from './blocks/types.ts';
import type { Rect } from './box.ts';
import type { StockClass } from './check-types.ts';
import type { Placed } from './frames.ts';
import type { Credentials } from './guard.ts';
import type { SlotEdits } from './layout-edits.ts';
import type { Palette, PaletteSource } from './palette.ts';
import type { SceneItem } from './scene.ts';
import type { Face, Frame, PrintDesign, PrintMotif, PrintPart } from './schema.ts';

/** Display strings, already formatted by the content builder. */
export interface LayoutContent {
  roles: Readonly<Record<string, string | readonly string[] | undefined>>;
  fields?: Readonly<Record<string, string | readonly string[] | undefined>>;
  /** The template's print fields (`paper.fields`) with their own labels: what `columns` reads. */
  extras?: readonly { label?: string; text: string }[];
  /** Cell states by role, one token per cell or chip, row-major (`layout-state.ts`). */
  states?: Readonly<Record<string, readonly string[] | undefined>>;
  /** The org name: logo initials. */
  brand: string;
  /** Time roles as epoch ms, for gauges (the display strings in `roles` cannot be subtracted). */
  times?: Readonly<Record<string, number>>;
  /** The `times` roles that are plain calendar dates: the same day in every zone, not an instant. */
  dateOnly?: readonly string[];
  /** The org's time zone: the wall clock and the calendar a gauge reads `times` in. */
  zone?: string;
}

export interface CodeDrawing<D> {
  drawing: D;
  /** Symbol width in modules, without the quiet zone. */
  modules: number;
}

export interface LayoutInput<D = unknown> {
  /** Resolved (`extends` applied). */
  design: PrintDesign;
  size: PaperSize;
  /** Card only: `both` lays out front and back, `front` the solo face. */
  faces?: 'both' | 'front';
  content: LayoutContent;
  /** Chosen design options; absent ones take the design's default. */
  options?: Readonly<Record<string, string>>;
  colours: PaletteSource;
  ink?: 'colour' | 'mono';
  /** Required, so a Test print without its watermark cannot come from leaving a flag out. */
  mode: 'live' | 'test';
  /** The org's edits to the design's slots by id: hide, rebind, retitle. */
  edits?: SlotEdits;
  /** `hide` leaves the logo slot out. */
  logo?: 'show' | 'hide';
  /** Overrides the focal point of every art slot, as fractions of the image. */
  artFocus?: readonly [number, number];
  /** Image refs the pens resolve: the logo, the holder photo, art by slot name. */
  images?: { logo?: string; photo?: string; art?: Readonly<Record<string, string>> };
  /** The print code and its drawing per symbology; `quad` is the QuadCode the page types, never the full key. */
  code: { value: string; quad?: string; draw: (symbology: 'qr' | 'code128') => CodeDrawing<D> };
  issued?: { n: number; at: string; zone?: string };
  /** The plan's credit: the words before the mark (`Powered by`), or the whole line when no mark is drawn. */
  credit?: string;
  /** Draw the PassBook mark after `credit`; `creditName` is the word after it. */
  creditMark?: boolean;
  creditName?: string;
  credentials: Credentials;
  parts?: ReadonlyMap<string, PrintPart>;
  /** Motif drawings by id; `glyph:blueprint` is the template's `display.icon`, resolved by the caller. */
  motifs?: ReadonlyMap<string, PrintMotif>;
  /** Secondary codes (`barcode`): the symbol of any value; undefined when the symbology cannot carry it. */
  second?: {
    draw: (symbology: 'qr' | 'code39' | 'code128', value: string) => CodeDrawing<D> | undefined;
  };
  /**
   * Public origins for `link` barcodes: the org's site, and where the claim page `/a` lives. Set
   * `claimBase` only when this print may carry a claim (paper `add` on and a holder-printable
   * kind, 4.3/3): the engine draws a claim QR whenever it is given.
   */
  links?: { orgSite?: string; claimBase?: string };
  /** Copy overrides by key; the rest come from `PRINT_LABELS`. */
  labels?: Readonly<Record<string, string>>;
  /** The org's saved block lists by region; a region without one draws the design's own (03 3.7). */
  blocks?: BlockLists;
  /** What the template can bind, when the caller knows it; else the content's own fields. */
  bind?: BindScope;
}

export interface FaceCtx<D = unknown> {
  input: LayoutInput<D>;
  palette: Palette;
  stock: StockClass;
  card: boolean;
  mono: boolean;
  face: Face;
  twoSided: boolean;
  page: Rect;
  options: Readonly<Record<string, string>>;
  /** The frame's baseline block lists, drawn until the org saves one. */
  baseline?: Frame['baseline'];
  /** The frame's region aliases and `none`s (03 3.2). */
  regions?: Frame['regions'];
  omitTo?: Frame['omitTo'];
  /** The region being laid out: block sizes are steps from its `base`, up to its `max` (03 3.3). */
  scale?: { base: number; max: number };
  /** The face's slots by id, for stacks. */
  slots: ReadonlyMap<string, Placed>;
  /** Records a slot the guard emptied. */
  blank: (id: string) => void;
  /** Records something the scene cannot draw (a link with no origin, a glyph with no art), so a caller can refuse. */
  undraw: (what: string) => void;
  /** Records a character set as `?` or its base letter. */
  lossy: (flag: boolean) => void;
  /** Records a block fitted: shrunk, dropped, cut short or still too tall. */
  fit: (event: FitEvent) => void;
  /** Records a code whose `well` or `none` ground was refused at draw: it is drawn on the plate. */
  fallback: (slot: string, reasons: string[]) => void;
}

/** One slot's output: its items and the height it used from the top of its rect. */
export interface Drawn<D = unknown> {
  items: SceneItem<D>[];
  h: number;
  /** Items that must draw above everything else on the face (the code tile and symbol). */
  top?: SceneItem<D>[];
  /** A region slot: where each drawn block sits, in page mm. Extra output; nothing draws from it. */
  blocks?: { id: string; rect: Rect }[];
  /** Fills in items that depend on the face's drawn text, once every slot has drawn. */
  after?: (texts: Rect[]) => void;
}

/** Slot drawers work on unknown drawings; only `code` places one, taken from the input. */
export type Draw = (ctx: FaceCtx, p: Placed) => Drawn | undefined;

/** Points to mm. */
export const PT = 25.4 / 72;
/** Line pitch as a multiple of the size. */
export const LEADING = 1.2;
/** Baseline below the line's top, as a multiple of the size. */
export const ASCENT = 0.8;
