import type { BrandMark } from '../../../shared/contracts/orgs.ts';
import type { BuddyPose } from '../../../shared/paper-buddy.ts';
import type { PaperDrawing } from '../../../web/paper/drawing.ts';
import type { Box, Pen, TextStyle } from './pdf-kit.ts';
import type { KitImage } from './staff-kit-image.ts';

/** One drawing instruction of a kit page, in millimetres from the top-left. The layout snapshot reads these. */
export type KitItem =
  | {
      k: 'rect';
      box: Box;
      fill?: string;
      stroke?: string;
      w?: number;
      /** One radius, or top-left, top-right, bottom-right, bottom-left. */
      r?: Radius;
      dash?: [number, number];
    }
  | {
      k: 'path';
      /** SVG path data in mm from the page's top-left: M, L, C, Q, A, Z and the rest. */
      d: string;
      /** Where the path's origin sits, in mm; 0, 0 when unset. */
      at?: { x: number; y: number };
      fill?: string;
      stroke?: string;
      w?: number;
      dash?: [number, number];
    }
  | {
      k: 'text';
      text: string;
      x: number;
      y: number;
      st: TextStyle;
      align?: 'left' | 'center' | 'right';
      boxW?: number;
    }
  | {
      k: 'line';
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      color: string;
      w: number;
      dash?: [number, number];
    }
  | {
      k: 'poly';
      pts: [number, number][];
      fill?: string;
      stroke?: string;
      w?: number;
      dash?: [number, number];
      /** 45 degree lines clipped to the shape; `gap` and `w` in mm. */
      hatch?: { color: string; gap: number; w: number };
    }
  | { k: 'icon'; name: string; x: number; y: number; size: number; color: string; w: number }
  | { k: 'code'; drawing: PaperDrawing; box: Box }
  | {
      k: 'image';
      img: KitImage;
      box: Box;
      /** Drawn when the picture cannot be decoded: the accent square with its initial. */
      alt: { letter: string; fill: string; st: TextStyle; r: number };
    }
  | { k: 'buddy'; box: Box; pose: BuddyPose }
  | { k: 'credit'; mark: BrandMark; right: number; baseline: number; size: number; color: string };

export type Radius = number | [number, number, number, number];

const round = (n: number) => Math.round(n * 100) / 100;

/** A page being laid out: the pen measures and wraps text, the items collect what `drawItems` replays. */
export class KitPage {
  readonly items: KitItem[] = [];
  readonly pen: Pen;
  readonly size: { w: number; h: number };
  constructor(pen: Pen, size: { w: number; h: number }) {
    this.pen = pen;
    this.size = size;
  }

  rect(
    box: Box,
    o: { fill?: string; stroke?: string; w?: number; r?: Radius; dash?: [number, number] } = {},
  ) {
    this.items.push({ k: 'rect', box, ...o });
  }

  /** A free shape: curves, arcs, open lines. `d` is SVG path data in mm from the page's top-left. */
  path(d: string, o: Omit<Extract<KitItem, { k: 'path' }>, 'k' | 'd'> = {}) {
    this.items.push({ k: 'path', d, ...o });
  }

  line(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    color: string,
    w: number,
    dash?: [number, number],
  ) {
    this.items.push({ k: 'line', x1, y1, x2, y2, color, w, ...(dash ? { dash } : {}) });
  }

  poly(pts: [number, number][], o: Omit<Extract<KitItem, { k: 'poly' }>, 'k' | 'pts'> = {}) {
    this.items.push({ k: 'poly', pts, ...o });
  }

  icon(name: string, x: number, y: number, size: number, color: string, w = size / 12) {
    this.items.push({ k: 'icon', name, x, y, size, color, w });
  }

  /** A real code, quiet zone included, drawn into `box`. */
  code(drawing: PaperDrawing, box: Box) {
    this.items.push({ k: 'code', drawing, box });
  }

  /** A shared picture (the org logo) in `box`, contained; `alt` draws instead when it is not a drawable PNG. */
  image(img: KitImage, box: Box, alt: Extract<KitItem, { k: 'image' }>['alt']) {
    this.items.push({ k: 'image', img, box, alt });
  }

  buddy(box: Box, pose: BuddyPose) {
    this.items.push({ k: 'buddy', box, pose });
  }

  credit(mark: BrandMark, right: number, baseline: number, size: number, color: string) {
    this.items.push({ k: 'credit', mark, right, baseline, size, color });
  }

  /** One line with its box top at `y`. Returns its width. */
  text(
    text: string,
    x: number,
    y: number,
    st: TextStyle,
    align?: 'left' | 'center' | 'right',
    boxW?: number,
  ): number {
    this.items.push({
      k: 'text',
      text,
      x,
      y,
      st,
      ...(align ? { align } : {}),
      ...(boxW ? { boxW } : {}),
    });
    return this.pen.measure(text, st);
  }

  /** Wrapped text from `y`; returns the height used. */
  para(text: string, x: number, y: number, w: number, st: TextStyle, maxLines?: number): number {
    const lines = this.pen.wrap(text, w, st, maxLines);
    const lh = this.pen.lineHeight(st);
    for (const [i, l] of lines.entries()) this.text(l, x, y + i * lh, { ...st, upper: false });
    return lines.length * lh;
  }

  /** The items with numbers rounded, for the layout snapshot. */
  snapshot(): KitItem[] {
    return JSON.parse(JSON.stringify(this.items), (_k, v) =>
      typeof v === 'number' ? round(v) : v,
    );
  }
}

/** A staff member who can approve at the door, as the run sheet lists them. */
export interface KitApproverRow {
  name: string;
  role: 'desk' | 'manager';
}

/** The forms "We accept" can name; Email is drawn apart, as the form with no code. */
export type KitForm = 'wallet' | 'page' | 'card' | 'paper';
