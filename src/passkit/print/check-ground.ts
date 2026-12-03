/** A code whose ground is the design's own (`well`, `none`): what may lie under it (02 1.4, 1.7). */

import { lightness } from '../template/paper-ink.ts';
import { inset, lenMm } from './box.ts';
import type { DoorCode } from './check-code.ts';
import { at, DOT_MM, type PlacedFace, type PrintIssue, QR_MODULES } from './check-types.ts';
import type { Placed } from './frames.ts';
import {
  type FillFact,
  fillFact,
  fillLight,
  GROUND_MONO_OUTLINE_MM,
  GROUND_NONE_PROVEN,
  groundProblems,
  lineDots,
  type MotifFact,
  motifLight,
  reaches,
} from './ground-rule.ts';
import type { Palette } from './palette.ts';
import type { PrintMotif } from './schema.ts';
import type { SlotOf } from './schema-slots.ts';

/** A repeated tile fills this share of its pitch (as `layout-motif.ts`). */
const TILE = 0.7;
const FRAME = 100;
const ARITY: Record<string, number> = {
  M: 2,
  L: 2,
  H: 1,
  V: 1,
  C: 6,
  S: 4,
  Q: 4,
  T: 2,
  A: 7,
  Z: 0,
};

/** An upper bound of a path's length in its frame: curves by their control polygon, arcs by half a turn. */
export function pathLength(d: string): number {
  let [x, y, sx, sy, total] = [0, 0, 0, 0, 0];
  let cmd = '';
  let args: number[] = [];
  const go = (nx: number, ny: number, bound = 1) => {
    total += Math.hypot(nx - x, ny - y) * bound;
    [x, y] = [nx, ny];
  };
  const run = () => {
    const rel = cmd === cmd.toLowerCase();
    const [ox, oy] = rel ? [x, y] : [0, 0];
    const a = args;
    switch (cmd.toUpperCase()) {
      case 'M':
        [x, y] = [(a[0] ?? 0) + ox, (a[1] ?? 0) + oy];
        [sx, sy] = [x, y];
        break;
      case 'L':
      case 'T':
        go((a[0] ?? 0) + ox, (a[1] ?? 0) + oy);
        break;
      case 'H':
        go((a[0] ?? 0) + (rel ? x : 0), y);
        break;
      case 'V':
        go(x, (a[0] ?? 0) + (rel ? y : 0));
        break;
      case 'C': {
        let [px, py] = [x, y];
        for (let i = 0; i < 6; i += 2) {
          const [qx, qy] = [(a[i] ?? 0) + ox, (a[i + 1] ?? 0) + oy];
          total += Math.hypot(qx - px, qy - py);
          [px, py] = [qx, qy];
        }
        [x, y] = [px, py];
        break;
      }
      case 'S':
      case 'Q': {
        const [c1x, c1y, ex, ey] = [0, 1, 2, 3].map((i) => (a[i] ?? 0) + (i % 2 ? oy : ox)) as [
          number,
          number,
          number,
          number,
        ];
        total += Math.hypot(c1x - x, c1y - y) + Math.hypot(ex - c1x, ey - c1y);
        [x, y] = [ex, ey];
        break;
      }
      case 'A':
        go((a[5] ?? 0) + ox, (a[6] ?? 0) + oy, Math.PI / 2);
        break;
      case 'Z':
        go(sx, sy);
        break;
    }
  };
  for (const [tok] of d.matchAll(/[A-Za-z]|[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi)) {
    if (/[A-Za-z]/.test(tok)) {
      cmd = tok;
      args = [];
      if (ARITY[tok.toUpperCase()] === 0) run();
      continue;
    }
    args.push(Number(tok));
    const n = ARITY[cmd.toUpperCase()] ?? 0;
    if (n > 0 && args.length === n) {
      run();
      args = [];
      if (cmd === 'M') cmd = 'L';
      if (cmd === 'm') cmd = 'l';
    }
  }
  return total;
}

/** The control points' box of a path, in its frame: an upper bound of the area of a filled shape. */
function pathBox(d: string): number {
  const n = [...d.matchAll(/[+-]?(?:\d+\.?\d*|\.\d+)/g)].map((m) => Number(m[0]));
  const xs = n.filter((_, i) => i % 2 === 0);
  const ys = n.filter((_, i) => i % 2 === 1);
  return (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
}

/** What a repeated motif covers per unit of area, and its widest stroke in mm, at this pitch; strokes as drawn, in whole dots. */
export function patternLoad(motif: PrintMotif, pitch: number) {
  const t = pitch * TILE;
  const k = t / FRAME;
  let area = 0;
  let line = 0;
  let filled = false;
  for (const p of motif.paths) {
    if (p.fill) filled = true;
    if (p.fill) area += pathBox(p.d) * k * k;
    if (p.stroke !== undefined) {
      const drawn = lineDots(p.stroke * k) * DOT_MM;
      area += pathLength(p.d) * k * drawn;
      line = Math.max(line, drawn);
    }
  }
  return { coverage: area / (pitch * pitch), line, filled };
}

/**
 * `well` and `none` draw only the dark modules, so what lies under the tile, the quiet zone
 * included, must stay light and thin (the shared `groundProblems`). A design in the registry may not
 * use `none` until `GROUND_NONE_PROVEN`.
 */
export function checkGround(
  face: PlacedFace,
  code: Placed,
  door: DoorCode,
  motifs: ReadonlyMap<string, PrintMotif> | undefined,
  issues: PrintIssue[],
  registered = false,
  palette?: Palette,
): void {
  const slot = code.slot as SlotOf<'code'>;
  if (!slot.ground || slot.ground === 'plate') return;
  const add = (detail: string) =>
    issues.push({ code: 'PRINT_CODE_GROUND', at: at(face, slot.id), detail });
  if (slot.ground === 'none' && registered && !GROUND_NONE_PROVEN)
    add('ground none is not proven on a printed card yet');
  const { tile } = door;
  const held = inset(tile, -GROUND_MONO_OUTLINE_MM);
  const module = door.symbolMm / QR_MODULES;
  const under = face.placed.filter(
    (p) =>
      p !== code && reaches(p.slot as { type: string; stroke?: { width: number } }, p.rect, tile),
  );
  const fills: FillFact[] = under
    .filter((p) => p.slot.type === 'fill')
    .map((p) => {
      const f = p.slot as SlotOf<'fill'>;
      return fillFact(f, p.rect, tile, held, palette ? fillLight(f, palette) : undefined);
    });
  const motifFacts: MotifFact[] = [];
  const others: string[] = [];
  for (const p of under) {
    const s = p.slot;
    if (s.type === 'fill') continue;
    if (s.type !== 'motif') {
      others.push(`${s.id} (${s.type})`);
      continue;
    }
    const data = motifs?.get(s.motif);
    const pitch = Math.max(2, s.repeat ? lenMm(s.repeat.gap, p.rect.w) : 2);
    const load = data ? patternLoad(data, pitch) : undefined;
    const keep = (s.opacity ?? 1) * (s.repeat?.opacity ?? 1);
    const light = palette ? motifLight(data, keep, palette) : undefined;
    motifFacts.push({
      id: s.id,
      ...(light === undefined ? {} : { l: light }),
      repeat: Boolean(s.repeat),
      measurable: Boolean(data),
      keep,
      lineMm: load?.line ?? 0,
      filled: load?.filled ?? false,
      coverage: load?.coverage ?? 0,
    });
  }
  for (const detail of groundProblems({
    ground: slot.ground,
    symbology: slot.symbology,
    dotsPerModule: Math.round(module / DOT_MM),
    fills,
    motifs: motifFacts,
    others,
    ...(palette ? { faceL: lightness(palette.bg) } : {}),
  }))
    add(detail);
}
