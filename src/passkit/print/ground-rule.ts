/**
 * One rule for a code whose ground is the design's own (`well`, `none`): what may lie under the
 * symbol and its quiet zone (02 1.4, 1.7). `checkDesign`, the save path and the draw all call
 * `groundProblems`; the draw falls back to the plate on any problem.
 */

import { lightness } from '../template/paper-ink.ts';
import { inset, inside, overlaps, type Rect } from './box.ts';
import { DOT_MM } from './check-types.ts';
import { mix, type Palette } from './palette.ts';
import type { PrintMotif } from './schema.ts';
import type { SlotOf } from './schema-slots.ts';

/** A tint over paper: the most ink a pattern keeps under a code (the 02 1.4 well tint). */
export const GROUND_MAX_OPACITY = 0.12;
/** A line crossing the symbol, in modules, after snapping to whole dots at 300 dpi. */
export const GROUND_MAX_LINE_MODULE = 0.15;
/** The share of the code field and its quiet zone that the pattern's shapes may cover. */
export const GROUND_MAX_COVERAGE = 0.15;
/** `none` needs at least this many dots per module. */
export const GROUND_NONE_MIN_DOTS = 14;
/** The paper under a code (a fill, or the face without one) must be at least this light (L*). */
export const GROUND_MIN_PAPER_L = 95;
/** A pattern line's final colour, tint included, must stay at or above this lightness (L*). */
export const GROUND_MIN_LINE_L = 80;
/** The mono outline of a fill (02 1.7) sits this far outside the tile. */
export const GROUND_MONO_OUTLINE_MM = 0.4;
/** No shipped design uses `none` until a SMART-21 print has decoded in the scan app (review 6E1). */
export const GROUND_NONE_PROVEN = false;

/** A line width in whole dots, at least one. */
export const lineDots = (mm: number): number => Math.max(1, Math.round(mm / DOT_MM));

export interface FillFact {
  id: string;
  /** A plain `paper` fill, no gradient. */
  plain: boolean;
  /** Holds the whole tile (and its mono outline, unless it bleeds). */
  holds: boolean;
  /** The fill reaches under the whole tile: corner radius and edge stroke taken off. */
  covers: boolean;
  /** It has an edge stroke, which would draw inside the tile unless the fill covers it. */
  stroked: boolean;
  /** Its resolved colour's L*; absent when no print colours are known (design time). */
  l?: number;
}

export interface MotifFact {
  id: string;
  repeat: boolean;
  measurable: boolean;
  /** Share of ink kept: slot opacity times the pattern's. */
  keep: number;
  /** Widest stroke in mm. */
  lineMm: number;
  /** Has filled shapes, whose width the rule cannot snap or limit. */
  filled: boolean;
  coverage: number;
  /** Lightest-case L* of the pattern's colours after the tint; absent at design time. */
  l?: number;
}

export interface GroundFacts {
  ground: 'well' | 'none';
  symbology: string;
  dotsPerModule: number;
  fills: FillFact[];
  motifs: MotifFact[];
  /** Ids of anything else (text, image, barcode...) that overlaps the tile. */
  others: string[];
  /** L* of the face's own background when no fill covers the tile; absent at design time. */
  faceL?: number;
}

/** Whether `target` lies inside `rect` with rounded corners, `edge` mm in from its outline. */
function containsRounded(rect: Rect, radius: number, edge: number, target: Rect): boolean {
  const box = inset(rect, edge);
  if (box.w <= 0 || box.h <= 0 || !inside(target, box)) return false;
  const r = Math.min(radius, box.w / 2, box.h / 2);
  for (const cx of [target.x, target.x + target.w])
    for (const cy of [target.y, target.y + target.h]) {
      const dx = Math.min(cx - box.x, box.x + box.w - cx);
      const dy = Math.min(cy - box.y, box.y + box.h - cy);
      if (dx < r && dy < r && (r - dx) ** 2 + (r - dy) ** 2 > r * r + 1e-9) return false;
    }
  return true;
}

/** Whether a slot at `rect` draws anything inside `tile`: a stroked fill reaches out by its width. */
export function reaches(
  slot: { type: string; stroke?: { width: number } },
  rect: Rect,
  tile: Rect,
) {
  const out = slot.type === 'fill' && slot.stroke ? slot.stroke.width : 0;
  return overlaps(inset(rect, -out), tile);
}

/** The lightest-case L* of a fill's colours (both ends of a gradient) in the resolved palette. */
export function fillLight(s: SlotOf<'fill'>, palette: Palette): number {
  return Math.min(
    ...[s.role, ...(s.gradient ? [s.gradient.to] : [])].map((r) => lightness(palette[r])),
  );
}

/** The darkest a pattern's colours draw in the resolved palette, tint included. */
export function motifLight(data: PrintMotif | undefined, keep: number, palette: Palette) {
  if (!data) return undefined;
  const roles = data.paths.flatMap((q) => [palette[q.role], palette.accent]);
  return Math.min(...roles.map((c) => lightness(mix(c, palette.paper, keep))));
}

/** The ground facts of a fill under the tile; `held` is the tile plus its mono outline. */
export function fillFact(
  s: SlotOf<'fill'>,
  rect: Rect,
  tile: Rect,
  held: Rect,
  l?: number,
): FillFact {
  const edge = s.stroke?.width ?? 0;
  const radius = s.radius ?? 0;
  return {
    id: s.id,
    plain: s.role === 'paper' && !s.gradient,
    holds: Boolean(s.bleed) || containsRounded(rect, radius, edge, held),
    covers: containsRounded(rect, radius, edge, tile),
    stroked: edge > 0,
    ...(l === undefined ? {} : { l }),
  };
}

export function groundProblems(f: GroundFacts): string[] {
  const out: string[] = [];
  if (f.symbology !== 'qr') return [`ground ${f.ground} on a ${f.symbology} code`];
  if (f.ground === 'none' && f.dotsPerModule < GROUND_NONE_MIN_DOTS)
    out.push(`none needs ${GROUND_NONE_MIN_DOTS} dots per module, got ${f.dotsPerModule}`);
  for (const p of f.fills) {
    if (!p.plain) out.push(`${p.id} under the code is not a plain paper fill`);
    else if (!p.holds) out.push(`${p.id} has an edge inside the code's quiet zone`);
    if (p.stroked && !p.covers) out.push(`${p.id}: the stroke of a fill reaches into the code`);
    if (p.l !== undefined && p.l < GROUND_MIN_PAPER_L)
      out.push(`${p.id} under the code is darker than L* ${GROUND_MIN_PAPER_L}`);
  }
  const cover = f.fills.some((p) => p.covers);
  if (f.ground === 'well' && !cover) out.push('a well needs a paper fill under the whole tile');
  if (!cover && f.faceL !== undefined && f.faceL < GROUND_MIN_PAPER_L)
    out.push(`the face under the code is darker than L* ${GROUND_MIN_PAPER_L}`);
  for (const id of f.others) out.push(`${id} under the code`);
  const total = f.motifs.reduce((n, m) => n + m.coverage, 0);
  if (total > GROUND_MAX_COVERAGE + 1e-9)
    out.push(
      `the patterns together cover ${Math.round(total * 100)} %, the most is ${Math.round(GROUND_MAX_COVERAGE * 100)} %`,
    );
  for (const m of f.motifs) {
    if (m.filled) out.push(`${m.id} has filled shapes, only lines may lie under a code`);
    if (!m.repeat) out.push(`${m.id} under the code must be a repeated pattern`);
    else if (!m.measurable) out.push(`${m.id}: motif cannot be measured`);
    if (m.keep > GROUND_MAX_OPACITY + 1e-9)
      out.push(
        `${m.id} is ${Math.round(m.keep * 100)} % ink, the most under a code is ${Math.round(GROUND_MAX_OPACITY * 100)} %`,
      );
    const dots = lineDots(m.lineMm);
    if (m.lineMm > 0 && dots > GROUND_MAX_LINE_MODULE * f.dotsPerModule + 1e-9)
      out.push(
        `${m.id} lines ${dots} dots, the most is ${Math.floor(GROUND_MAX_LINE_MODULE * f.dotsPerModule)}`,
      );
    if (m.l !== undefined && m.l < GROUND_MIN_LINE_L)
      out.push(`${m.id} draws darker than L* ${GROUND_MIN_LINE_L}`);
  }
  return out;
}
