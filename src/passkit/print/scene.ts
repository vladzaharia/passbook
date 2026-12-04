// The scene the print engine lays out and the pens draw (PDF and SVG). Pure data: no DOM, no pdf-lib.
// Lengths are millimetres from the page's top-left corner; font sizes are millimetres too.
import type { FitEvent } from './blocks/types.ts';

/** A PDF font file name: a Rubik weight, JetBrains Mono, or the Noto Sans fallback. */
export type SceneFace =
  | 'Rubik-Regular'
  | 'Rubik-Medium'
  | 'Rubik-SemiBold'
  | 'Rubik-Bold'
  | 'JetBrainsMono-Bold'
  | 'NotoSans-Regular'
  | 'NotoSans-Bold';

export interface SceneRun {
  text: string;
  face: SceneFace;
  /** On a row's first run, when the face could not draw it as given: the text before it became "?". */
  src?: string;
}

export interface SceneBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SceneGradient {
  from: string;
  to: string;
  /** Degrees, 0 = top to bottom. */
  angle: number;
}

/** An outline. `role` is the palette role, already resolved to a colour by the engine. */
export interface SceneStroke {
  width: number;
  role: string;
}

export interface SceneRect extends SceneBox {
  type: 'rect';
  fill: string | SceneGradient;
  radius?: number;
  stroke?: SceneStroke;
}

/** SVG path data in the box's frame (mm from its top-left corner), for motifs and gauges. */
export interface ScenePath extends SceneBox {
  type: 'path';
  d: string;
  fill?: string;
  stroke?: SceneStroke;
}

export interface SceneImage extends SceneBox {
  type: 'image';
  ref: string;
  fit: 'cover' | 'contain';
  /** Focal point as fractions of the image, for cover. */
  focal?: { x: number; y: number };
  opacity?: number;
  /** Fades the image out towards one edge. */
  fade?: 'top' | 'bottom' | 'left' | 'right';
  greyscale?: boolean;
}

/** One laid-out line. `width` is the engine's measured width, which the SVG pen forces with textLength. */
export interface SceneText {
  type: 'text';
  x: number;
  baseline: number;
  width: number;
  size: number;
  color: string;
  /** Extra space after each character, in mm. */
  letterSpacing: number;
  /** Outline-only glyphs (the Test watermark): a stroke instead of a fill. */
  outline?: { width: number; color: string };
  runs: SceneRun[];
}

/** A print code (QR or Code 128). `drawing` is the caller's drawing type; the engine only places it. */
export interface SceneCode<D = unknown> extends SceneBox {
  type: 'code';
  drawing: D;
  /** One module in mm. */
  module: number;
  /** The door code or the second code. */
  role: 'door' | 'second';
  /** The light modules are the ground under the code: the pens draw no white box behind the symbol. */
  clear?: true;
}

export interface SceneLine {
  type: 'line';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  width: number;
  /** Dash and gap in mm; absent is solid. */
  dash?: [number, number];
}

export interface SceneClip extends SceneBox {
  type: 'clip';
  radius?: number;
  items: SceneItem[];
}

export interface SceneGroup {
  type: 'group';
  /** Translate, then rotate about the translated origin (degrees), for the sheet composer. */
  x: number;
  y: number;
  rotate?: number;
  /** Draws the content n times, each moved by (dx, dy) mm from the last, as one PDF form XObject. */
  repeat?: { n: number; dx: number; dy: number };
  items: SceneItem[];
}

export type SceneItem<D = unknown> =
  | SceneRect
  | ScenePath
  | SceneImage
  | SceneText
  | SceneCode<D>
  | SceneLine
  | SceneClip
  | SceneGroup;

export interface ScenePage<D = unknown> {
  wMm: number;
  hMm: number;
  face: 'front' | 'back' | 'solo';
  items: SceneItem<D>[];
}

export interface Scene<D = unknown> {
  pages: ScenePage<D>[];
  /** True when a character neither font has was set as "?" or its base letter. */
  lossy: boolean;
  /** Slots the credential guard emptied (01 4.2). */
  blanked?: string[];
  /** Slot types the design uses that have no drawer yet: the scene is missing them. */
  undrawn?: string[];
  /** Blocks fitting changed or could not fit (03 3.6). */
  fit?: FitEvent[];
  /** Codes whose `well` or `none` ground was refused at draw and drawn on the plate (`print.ground.fallback`). */
  groundFallback?: { slot: string; reasons: string[] }[];
}

/** A Code 128 drawing strokes its bars; a QR or Data Matrix fills square modules. */
export const isBarDrawing = (d: {
  paths: readonly { strokeWidth?: string | undefined }[];
}): boolean => d.paths.some((p) => p.strokeWidth);
