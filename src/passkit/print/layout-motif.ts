/** The `motif` slot (01 2.6.2): a named drawing in a 100 × 100 frame, drawn as `path` items. */
import { lenMm, overlaps, type Rect } from './box.ts';
import { DOT_MM } from './check-types.ts';
import type { Placed } from './frames.ts';
import { lineDots } from './ground-rule.ts';
import { padded, type Ruling, ruledSegments } from './layout-clear.ts';
import { groundTile } from './layout-code.ts';
import { derivedMono } from './layout-media.ts';
import { boundValue } from './layout-text.ts';
import type { Draw, FaceCtx } from './layout-types.ts';
import { scalePath } from './motif-path.ts';
import { isFullRuling } from './motif-ruling.ts';
import { cardFill, INK, mix } from './palette.ts';
import type { SceneItem, ScenePath } from './scene.ts';
import type { PrintMotif } from './schema.ts';
import type { SlotOf } from './schema-slots.ts';

export { mix } from './palette.ts';

const FRAME = 100;
/** Outline of a mono motif, and of its highlighted path, in mm. */
const MONO_LINE = 0.3;
const MONO_HIGHLIGHT = 0.6;
/** An unselected named path, once a highlight picks others: how much of its colour stays. */
const MUTED = 0.35;
/** A repeated tile fills this much of its pitch. */
const TILE = 0.7;
const MAX_LINE = 60;

const slug = (v: string) =>
  v
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/** A path is selected by an id equal to the value's slug, or ending in `-<slug>` (`gate-a` for "A"). */
const selects = (id: string | undefined, want: string) =>
  want !== '' && id !== undefined && (id === want || id.endsWith(`-${want}`));

interface Look {
  /** Percent of the colour kept; 1 draws as given. */
  keep: number;
  want: string;
  /** The motif is drawn as outlines only. */
  outline: boolean;
  /** What a tint fades towards: the face's `bg`, or `paper` over a code's ground. */
  backdrop: string;
  /** Strokes snap to whole dots at 300 dpi (over a code's ground). */
  snap?: boolean;
}

/** One motif's paths in a square of `side` mm whose top-left corner is (x, y). */
function paths(ctx: FaceCtx, m: PrintMotif, at: Rect, look: Look): ScenePath[] {
  const k = at.w / FRAME;
  const named = m.paths.some((p) => selects(p.id, look.want));
  return m.paths.map((p) => {
    const hit = named && selects(p.id, look.want);
    const dim = named && p.id !== undefined && !hit;
    const base = ctx.palette[hit ? 'accent' : p.role];
    const colour = (c: string) =>
      cardFill(mix(c, look.backdrop, dim ? look.keep * MUTED : look.keep), ctx.card && !ctx.mono);
    const item: ScenePath = {
      type: 'path',
      x: at.x,
      y: at.y,
      w: at.w,
      h: at.h,
      d: scalePath(p.d, k),
    };
    if (look.outline)
      return { ...item, stroke: { width: hit ? MONO_HIGHLIGHT : MONO_LINE, role: INK } };
    if (p.fill) item.fill = colour(base);
    if (p.stroke !== undefined) {
      const w = p.stroke * k;
      item.stroke = { width: look.snap ? lineDots(w) * DOT_MM : w, role: colour(base) };
    }
    return item;
  });
}

/** Tiles of the motif at `angle` over the box, a row per group, clipped to the box. */
function tiled(box: Rect, pitch: number, angle: number, tile: ScenePath[], t: number): SceneItem[] {
  const half = Math.hypot(box.w, box.h) / 2;
  const n = Math.min(MAX_LINE, Math.ceil((2 * half) / pitch) + 1);
  const [cx, cy] = [box.x + box.w / 2, box.y + box.h / 2];
  const rad = (angle * Math.PI) / 180;
  const [c, s] = [Math.cos(rad), Math.sin(rad)];
  const off = (pitch - t) / 2;
  const rows: SceneItem[] = [];
  for (let r = 0; r < n; r++) {
    const [lx, ly] = [-half, -half + r * pitch];
    rows.push({
      type: 'group',
      x: cx + lx * c - ly * s,
      y: cy + lx * s + ly * c,
      rotate: angle,
      repeat: { n, dx: pitch, dy: 0 },
      items: tile.map((p) => ({ ...p, x: off, y: off })),
    });
  }
  return [{ type: 'clip', ...box, items: rows }];
}

const HORIZONTAL = /^M\s*-?[\d.]+[\s,]+(-?[\d.]+)\s*H\s*-?[\d.]+$/;
/** A tile of straight horizontal strokes as a ruling; undefined for any other drawing, which draws whole. */
function ruling(tile: ScenePath[], box: Rect, pitch: number, angle: number): Ruling | undefined {
  const lines: Ruling['lines'] = [];
  for (const p of tile) {
    const y = HORIZONTAL.exec(p.d.trim());
    if (!y || !p.stroke || p.fill) return undefined;
    lines.push({ at: Number(y[1]) / p.h, width: p.stroke.width, color: p.stroke.role });
  }
  return { box, pitch, angle, lines, tile: TILE, holes: [], maxRows: MAX_LINE };
}

/** `items` clipped to `box` minus `hole`: the four bands around it. */
export function around(box: Rect, hole: Rect | undefined, items: SceneItem[]): SceneItem[] {
  if (!hole) return items;
  const [x0, y0] = [Math.max(box.x, hole.x), Math.max(box.y, hole.y)];
  const [x1, y1] = [
    Math.min(box.x + box.w, hole.x + hole.w),
    Math.min(box.y + box.h, hole.y + hole.h),
  ];
  const bands: Rect[] = [
    { x: box.x, y: box.y, w: box.w, h: y0 - box.y },
    { x: box.x, y: y1, w: box.w, h: box.y + box.h - y1 },
    { x: box.x, y: y0, w: x0 - box.x, h: y1 - y0 },
    { x: x1, y: y0, w: box.x + box.w - x1, h: y1 - y0 },
  ];
  return bands.filter((b) => b.w > 1e-6 && b.h > 1e-6).map((b) => ({ type: 'clip', ...b, items }));
}

export const drawMotif: Draw = (ctx, p: Placed) => {
  const s = p.slot as SlotOf<'motif'>;
  const motif = ctx.input.motifs?.get(s.motif);
  if (!motif) {
    // The template's own icon has no drawing here: say so, never a silent blank.
    if (s.motif === 'glyph:blueprint') ctx.undraw(s.motif);
    return undefined;
  }
  const mono = derivedMono(ctx);
  if (mono && s.mono !== 'stroke') return undefined;
  const bound = boundValue(ctx, s.highlight);
  const want = slug(typeof bound === 'string' ? bound : (bound?.[0] ?? ''));
  const r = p.rect;
  // Over a code that has no tile the pattern fades to paper, and in mono leaves the tile free.
  const tile = groundTile(ctx);
  const under = tile !== undefined && overlaps(r, tile);
  const look: Look = {
    keep: s.opacity ?? 1,
    want,
    outline: mono,
    backdrop: under ? ctx.palette.paper : ctx.palette.bg,
    ...(under ? { snap: true } : {}),
  };
  if (s.repeat) {
    const pitch = Math.max(2, lenMm(s.repeat.gap, r.w));
    const t = pitch * TILE;
    const keep = look.keep * s.repeat.opacity;
    const tiles = paths(ctx, motif, { x: 0, y: 0, w: t, h: t }, { ...look, keep });
    if (s.clear && isFullRuling(motif)) {
      const ruled = ruling(tiles, r, pitch, s.repeat.angle);
      if (ruled) {
        const group: SceneItem = { type: 'group', x: 0, y: 0, items: [] };
        const hole = under && mono && tile ? [tile] : [];
        return {
          items: [group],
          h: r.h,
          after: (texts) => {
            group.items = ruledSegments({ ...ruled, holes: [...texts.map(padded), ...hole] });
          },
        };
      }
    }
    const rows = tiled(r, pitch, s.repeat.angle, tiles, t);
    return { items: under && mono ? around(r, tile, rows) : rows, h: r.h };
  }
  const cover = s.bleed === true;
  const side = cover ? Math.max(r.w, r.h) : Math.min(r.w, r.h);
  const [cx, cy] = [r.x + r.w / 2, r.y + r.h / 2];
  const box = {
    x: s.rotate ? -side / 2 : cx - side / 2,
    y: s.rotate ? -side / 2 : cy - side / 2,
    w: side,
    h: side,
  };
  let items: SceneItem[] = paths(ctx, motif, box, look);
  if (s.rotate) items = [{ type: 'group', x: cx, y: cy, rotate: s.rotate, items }];
  // Library art can run past its 100 x 100 frame: it never paints outside its slot.
  items = [{ type: 'clip', ...r, items }];
  return { items: under && mono ? around(r, tile, items) : items, h: r.h };
};
