/** A code whose ground is the design's own (`well`, `none`): what may lie under it (02 1.4, 1.7). */
import { inset, inside, lenMm, overlaps } from './box.ts';
import type { DoorCode } from './check-code.ts';
import { at, type PlacedFace, type PrintIssue, QR_MODULES } from './check-types.ts';
import { above, type Placed } from './frames.ts';
import type { PrintMotif } from './schema.ts';
import type { SlotOf } from './schema-slots.ts';

/** A tint over paper stays at or above L* 80 for any ink when at most 20 % of it is kept. */
export const GROUND_MAX_OPACITY = 0.2;
/** A line is at most a quarter of a module wide, so a module's light cells stay open. */
export const GROUND_MAX_LINE_MODULE = 0.25;
/** At most 30 % of the code field and its quiet zone is covered by the pattern's shapes. */
export const GROUND_MAX_COVERAGE = 0.3;
/** The mono outline of a fill (02 1.7) sits this far outside the tile. */
export const GROUND_MONO_OUTLINE_MM = 0.4;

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

/** What a repeated motif covers per unit of area, and its widest stroke in mm, at this pitch. */
export function patternLoad(motif: PrintMotif, pitch: number) {
  const t = pitch * TILE;
  const k = t / FRAME;
  let area = 0;
  let line = 0;
  for (const p of motif.paths) {
    if (p.fill) area += pathBox(p.d) * k * k;
    if (p.stroke !== undefined) {
      area += pathLength(p.d) * p.stroke * k * k;
      line = Math.max(line, p.stroke * k);
    }
  }
  return { coverage: area / (pitch * pitch), line };
}

/**
 * `well` and `none` draw only the dark modules, so what lies under the tile, the quiet zone
 * included, must stay light and thin: only paper fills that hold the tile (and its mono outline),
 * and one repeated pale line pattern with lines a fraction of a module wide.
 */
export function checkGround(
  face: PlacedFace,
  code: Placed,
  door: DoorCode,
  motifs: ReadonlyMap<string, PrintMotif> | undefined,
  issues: PrintIssue[],
): void {
  const slot = code.slot as SlotOf<'code'>;
  if (!slot.ground || slot.ground === 'plate') return;
  const add = (detail: string) =>
    issues.push({ code: 'PRINT_CODE_GROUND', at: at(face, slot.id), detail });
  if (slot.symbology !== 'qr') {
    add(`ground ${slot.ground} on a ${slot.symbology} code`);
    return;
  }
  const { tile } = door;
  const held = inset(tile, -GROUND_MONO_OUTLINE_MM);
  const module = door.symbolMm / QR_MODULES;
  const fills = face.placed.filter(
    (p) => p !== code && p.slot.type === 'fill' && overlaps(p.rect, tile),
  );
  for (const p of fills) {
    const s = p.slot as SlotOf<'fill'>;
    if (s.role !== 'paper' || s.gradient) add(`${s.id} under the code is not a plain paper fill`);
    else if (!s.bleed && !inside(held, p.rect))
      add(`${s.id} has an edge inside the code's quiet zone`);
  }
  const cover = fills.find((p) => inside(tile, p.rect));
  if (slot.ground === 'well' && !cover) add('a well needs a paper fill under the whole tile');
  for (const p of face.placed) {
    if (p === code || !overlaps(p.rect, tile) || p.slot.type === 'fill') continue;
    const s = p.slot;
    if (s.type !== 'motif') {
      add(`${s.id} (${s.type}) under the code`);
      continue;
    }
    // A well hides what lies below it; anything above it is the pattern's business.
    if (slot.ground === 'well' && cover && !above(p, cover)) continue;
    if (!s.repeat) {
      add(`${s.id} under the code must be a repeated pattern`);
      continue;
    }
    const data = motifs?.get(s.motif);
    if (!data) {
      add(`${s.id}: motif ${s.motif} cannot be measured`);
      continue;
    }
    const keep = (s.opacity ?? 1) * s.repeat.opacity;
    if (keep > GROUND_MAX_OPACITY + 1e-9)
      add(`${s.id} is ${Math.round(keep * 100)} % ink, the most under a code is 20 %`);
    const load = patternLoad(data, Math.max(2, lenMm(s.repeat.gap, p.rect.w)));
    const maxLine = GROUND_MAX_LINE_MODULE * module;
    if (load.line > maxLine + 1e-9)
      add(`${s.id} lines ${load.line.toFixed(2)} mm, the most is ${maxLine.toFixed(2)} mm`);
    if (load.coverage > GROUND_MAX_COVERAGE + 1e-9)
      add(`${s.id} covers ${Math.round(load.coverage * 100)} %, the most is 30 %`);
  }
}
