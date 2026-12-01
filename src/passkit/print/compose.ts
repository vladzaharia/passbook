/**
 * The home sheet composer (02 1.3, 1.10): a card's faces or a strip on an A4 or Letter sheet, placed
 * by `sheetLayout`, with cut and fold marks and the shared carrier in the lower half.
 */
import { PRINT_SHEET } from '../../shared/copy/print-sheet.ts';
import { sheetLayout } from '../template/paper-geometry.ts';
import { type PaperSheet, type PaperSize, sheetApplies } from '../template/paper-sizes.ts';
import type { Rect } from './box.ts';
import { type Credentials, guard } from './guard.ts';
import { sceneSafe } from './guard-scene.ts';
import { LABEL_PT, setText } from './layout-text.ts';
import { fontRuns, textWidth } from './measure.ts';
import { INK } from './palette.ts';
import type { SceneBox, SceneItem, ScenePage } from './scene.ts';

const MARGIN = 12;
const FOLD_GREY = '#9CA3B1';
const CUT_WIDTH = 0.25;
const GLYPH = 3;
const GLYPH_GAP = 0.5;
const FACE_TOLERANCE = 0.01;
const BODY_PT = 8;

/** The shared carrier's words, already display strings; the composer guards each (01 4.2). */
export interface Carrier {
  brand: string;
  contact?: readonly string[];
  meta?: string;
}

/** A composer input that does not match its sheet. `code` is stable for logs. */
export class ComposeError extends Error {
  readonly code = 'PRINT_COMPOSE';
}

export interface ComposeInput<D = unknown> {
  size: PaperSize;
  sheet: PaperSheet;
  /** Front then back for a card, the one face for a strip. */
  faces: readonly ScenePage<D>[];
  carrier: Carrier;
  credentials: Credentials;
}

interface Bleed {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** Items that reach a bled edge run past it, so a cut that wanders still leaves colour. */
function bled<D>(items: SceneItem<D>[], w: number, h: number, b: Bleed): SceneItem<D>[] {
  const e = 1e-6;
  return items.map((i) => {
    if (i.type !== 'rect' && i.type !== 'image') return i;
    const left = i.x <= e ? b.left : 0;
    const top = i.y <= e ? b.top : 0;
    const right = i.x + i.w >= w - e ? b.right : 0;
    const bottom = i.y + i.h >= h - e ? b.bottom : 0;
    return { ...i, x: i.x - left, y: i.y - top, w: i.w + left + right, h: i.h + top + bottom };
  });
}

function faceGroup<D>(page: ScenePage<D>, box: Rect, rotated: boolean, bleed: Bleed): SceneItem<D> {
  const clip: SceneItem<D> = {
    type: 'clip',
    x: -bleed.left,
    y: -bleed.top,
    w: box.w + bleed.left + bleed.right,
    h: box.h + bleed.top + bleed.bottom,
    items: bled(page.items, box.w, box.h, bleed),
  };
  return rotated
    ? { type: 'group', x: box.x + box.w, y: box.y + box.h, rotate: 180, items: [clip] }
    : { type: 'group', x: box.x, y: box.y, items: [clip] };
}

const line = (
  [x1, y1, x2, y2]: [number, number, number, number],
  color: string,
  more: { dash?: [number, number] } = {},
): SceneItem => ({ type: 'line', x1, y1, x2, y2, color, width: CUT_WIDTH, ...more });

/** The dashed fold line with "Fold" centred on it and a gap in the line. */
function foldMark(seg: [number, number, number, number]): SceneItem[] {
  const [x1, y1, x2, y2] = seg;
  const pt = LABEL_PT.page;
  const { runs } = fontRuns('bold', PRINT_SHEET.fold.toUpperCase());
  const mm = pt * (25.4 / 72);
  const width = textWidth(runs, mm, 0.08 * mm);
  const half = width / 2 + 1.5;
  const horizontal = y1 === y2;
  const cx = (x1 + x2) / 2;
  const cy = (y1 + y2) / 2;
  const dash: [number, number] = [2, 1.5];
  const pieces: [number, number, number, number][] = horizontal
    ? [
        [x1, y1, cx - half, y2],
        [cx + half, y1, x2, y2],
      ]
    : [
        [x1, y1, x2, cy - half],
        [x1, cy + half, x2, y2],
      ];
  const text = {
    type: 'text' as const,
    x: -width / 2,
    baseline: 0.35 * mm,
    width,
    size: mm,
    color: FOLD_GREY,
    letterSpacing: 0.08 * mm,
    runs,
  };
  return [
    ...pieces.map((p) => line(p, FOLD_GREY, { dash })),
    {
      type: 'group',
      x: cx,
      y: cy,
      ...(horizontal ? {} : { rotate: 270 }),
      items: [text],
    },
  ];
}

/** Scissors, 3 mm: two blades crossing and two rings. */
function scissors(x: number, y: number): SceneItem {
  const box: SceneBox = { x, y, w: GLYPH, h: GLYPH };
  const ring = (cx: number, cy: number) =>
    `M${cx - 0.5} ${cy}a0.5 0.5 0 1 0 1 0a0.5 0.5 0 1 0 -1 0`;
  return {
    type: 'path',
    ...box,
    d: `M0.4 0.2L2.6 2.1M2.6 0.2L0.4 2.1${ring(0.6, 2.5)}${ring(2.4, 2.5)}`,
    stroke: { width: 0.25, role: INK },
  };
}

/**
 * The scissors sit past the outer end of the first cut tick, centred on the cut line, so they
 * never cover the face or its bleed. A glyph that would leave the page is pulled back onto it.
 */
function scissorsAt(seg: [number, number, number, number], page: Rect): SceneItem {
  const [x1, y1, x2, y2] = seg;
  const along = (from: number, to: number) =>
    to >= from ? to + GLYPH_GAP : to - GLYPH - GLYPH_GAP;
  const [x, y] = y1 === y2 ? [along(x1, x2), y1 - GLYPH / 2] : [x1 - GLYPH / 2, along(y1, y2)];
  return scissors(
    Math.min(Math.max(0, x), page.w - GLYPH),
    Math.min(Math.max(0, y), page.h - GLYPH),
  );
}

/** The lower half: org header, how to cut and fold, contact, `meta`. */
function carrier(input: ComposeInput, page: Rect, top: number): SceneItem[] {
  const safe = (v: string | undefined) => guard(v, input.credentials);
  const w = page.w - 2 * MARGIN;
  const items: SceneItem[] = [];
  let y = top;
  const place = (text: string | undefined, pt: number, key: 'bold' | 'regular') => {
    const value = safe(text);
    if (!value) return;
    const set = setText({
      key,
      text: value,
      rect: { x: MARGIN, y, w, h: page.h - MARGIN - y },
      size: [pt, pt],
      lines: 2,
      colour: () => INK,
    });
    if (!set) return;
    items.push(...set.items);
    y += set.h + 3;
  };
  place(input.carrier.brand, 17, 'bold');
  const how = [
    PRINT_SHEET.cut,
    PRINT_SHEET.cutHow,
    input.faces.length > 1 ? PRINT_SHEET.foldHow : undefined,
  ];
  for (const h of how) place(h, BODY_PT, 'regular');
  for (const c of input.carrier.contact ?? []) place(c, BODY_PT, 'regular');
  const meta = setText({
    key: 'regular',
    text: safe(input.carrier.meta) ?? '',
    rect: { x: MARGIN, y: page.h - MARGIN - 6, w, h: 6 },
    size: [7, 7],
    lines: 1,
    valign: 'bottom',
    colour: () => INK,
  });
  if (meta) items.push(...meta.items);
  // Lines that each pass can still spell a credential between them: the whole carrier goes.
  return sceneSafe({ items, h: 0 }, 'text', input.credentials) ? items : [];
}

export function composeSheet<D>(input: ComposeInput<D>): ScenePage<D> {
  if (!sheetApplies(input.size)) throw new Error(`No home sheet for ${input.size}`);
  const layout = sheetLayout(input.size, input.sheet);
  const { page } = layout;
  const items: SceneItem<D>[] = [];
  if (input.faces.length !== layout.faces.length)
    throw new ComposeError(
      `${input.size} on ${input.sheet} takes ${layout.faces.length} faces, got ${input.faces.length}`,
    );
  layout.faces.forEach((f, i) => {
    const face = input.faces[i] as ScenePage<D>;
    if (
      Math.abs(face.wMm - f.box.w) > FACE_TOLERANCE ||
      Math.abs(face.hMm - f.box.h) > FACE_TOLERANCE
    )
      throw new ComposeError(
        `face ${i} of ${input.size} is ${face.wMm} x ${face.hMm} mm, the sheet places ${f.box.w} x ${f.box.h}`,
      );
    items.push(faceGroup(face, f.box, f.rotated, f.bleed));
  });
  for (const c of layout.cuts) items.push(line(c, INK) as SceneItem<D>);
  if (layout.fold) items.push(...(foldMark(layout.fold) as SceneItem<D>[]));
  const first = layout.cuts[0];
  if (first) items.push(scissorsAt(first, page) as SceneItem<D>);
  const bottom = Math.max(...layout.faces.map((f) => f.box.y + f.box.h));
  const top = Math.max(page.h / 2, bottom + 8);
  items.push(...(carrier(input as ComposeInput, page, top) as SceneItem<D>[]));
  return { wMm: page.w, hMm: page.h, face: 'front', items };
}
