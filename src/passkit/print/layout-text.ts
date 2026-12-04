/** Text on the type scale (02 1.1): `text` (with `rotate`) and `lines`, and the shared label. */
import { PRINT_LABELS } from '../../shared/copy/print.ts';
import type { Rect } from './box.ts';
import type { StockClass } from './check-types.ts';
import { above, type Placed } from './frames.ts';
import { guard } from './guard.ts';
import { ASCENT, type Draw, type FaceCtx, LEADING, PT } from './layout-types.ts';
import { ellipsize, type FontKey, fitText, fontRuns, textWidth, wrapText } from './measure.ts';
import { textColour } from './palette.ts';
import type { SceneItem, SceneText } from './scene.ts';
import { type Binding, type Colour, STEPS } from './schema-base.ts';
import type { SlotOf } from './schema-slots.ts';

export interface SetOptions {
  key: FontKey;
  text: string;
  rect: Rect;
  /** `[max, min]` in pt; sizes between are the scale's steps only. */
  size: readonly [number, number];
  lines: number;
  /** Tracking in em. */
  ls?: number;
  align?: 'left' | 'center' | 'right';
  valign?: 'top' | 'middle' | 'bottom';
  colour: (pt: number) => string;
}

export interface SetText {
  items: SceneText[];
  /** Height used from the top of the block. */
  h: number;
  pt: number;
  lossy: boolean;
}

/** Lines of `mm` text that fit `h`. */
const fitLines = (h: number, mm: number) => Math.floor((h - mm) / (mm * LEADING) + 1 + 1e-9);

function place(o: SetOptions, pt: number, rows: string[], lossy: boolean): SetText {
  const mm = pt * PT;
  const spacing = (o.ls ?? 0) * mm;
  const h = (rows.length - 1) * mm * LEADING + mm;
  const top =
    o.valign === 'bottom'
      ? o.rect.y + o.rect.h - h
      : o.valign === 'middle'
        ? o.rect.y + (o.rect.h - h) / 2
        : o.rect.y;
  const items = rows.map((row, i): SceneText => {
    const { runs } = fontRuns(o.key, row);
    const width = textWidth(runs, mm, spacing);
    const x =
      o.align === 'right'
        ? o.rect.x + o.rect.w - width
        : o.align === 'center'
          ? o.rect.x + (o.rect.w - width) / 2
          : o.rect.x;
    return {
      type: 'text',
      x,
      baseline: top + i * mm * LEADING + ASCENT * mm,
      width,
      size: mm,
      color: o.colour(pt),
      letterSpacing: spacing,
      runs,
    };
  });
  return { items, h, pt, lossy };
}

/**
 * Sets text in its box: the largest scale step at which it wraps within the lines allowed without
 * breaking a word; at the smallest step it breaks and ends in an ellipsis.
 */
export function setText(o: SetOptions): SetText | undefined {
  const text = o.text.replace(/\s+/g, ' ').trim();
  if (!text) return undefined;
  const [max, min] = o.size;
  const steps = (STEPS as readonly number[]).filter((s) => s <= max && s > min).reverse();
  const { runs, lossy } = fontRuns(o.key, text);
  const drawn = runs.map((r) => r.text).join('');
  for (const pt of steps) {
    const mm = pt * PT;
    const allowed = Math.min(o.lines, fitLines(o.rect.h, mm));
    if (allowed < 1) continue;
    const rows = wrapText(o.key, text, mm, o.rect.w, (o.ls ?? 0) * mm);
    if (rows.length <= allowed && rows.join(' ') === drawn) return place(o, pt, rows, lossy);
  }
  const mm = min * PT;
  const f = fitText({
    key: o.key,
    text,
    size: [mm, mm],
    maxWidth: o.rect.w,
    lines: Math.max(1, Math.min(o.lines, fitLines(o.rect.h, mm))),
    spacing: (o.ls ?? 0) * mm,
  });
  return place(
    o,
    min,
    f.lines.map((l) => l.text),
    f.lossy,
  );
}

/** Label size in pt and gap to its value in mm, per stock (02 1.2). */
export const LABEL_PT: Record<StockClass, number> = { card: 6, strip: 7, half: 7, page: 8 };
export const LABEL_GAP: Record<StockClass, number> = { card: 0.9, strip: 0.8, half: 0.8, page: 1 };

/** The role a label takes: `fg` over a coloured fill, `accent` on paper (02 1.2). */
export function labelRole(ctx: FaceCtx, rect: Rect): 'fg' | 'accent' {
  const x = rect.x + rect.w / 2;
  const y = rect.y + rect.h / 2;
  let under: Placed | undefined;
  for (const p of ctx.slots.values()) {
    const r = p.rect;
    if (p.slot.type !== 'fill' || x < r.x || x > r.x + r.w || y < r.y || y > r.y + r.h) continue;
    if (!under || above(p, under)) under = p;
  }
  return under?.slot.type === 'fill' && under.slot.role !== 'paper' ? 'fg' : 'accent';
}

/** A label: uppercase Rubik bold, +0.08 em, accent on paper, fg on a fill (ink under 7 pt). */
export function setLabel(
  ctx: FaceCtx,
  text: string,
  rect: Rect,
  align: 'left' | 'center' = 'left',
): SetText | undefined {
  const pt = LABEL_PT[ctx.stock];
  const role = labelRole(ctx, rect);
  return setText({
    key: 'bold',
    text: text.toUpperCase(),
    rect,
    size: [pt, pt],
    lines: 1,
    ls: 0.08,
    align,
    colour: (p) => textColour(ctx.palette, role, p),
  });
}

/** A bound value as a display string or list. */
export function boundValue(
  ctx: FaceCtx,
  bind: Binding | undefined,
): string | readonly string[] | undefined {
  if (!bind) return undefined;
  const c = ctx.input.content;
  return 'role' in bind ? own(c.roles, bind.role) : own(c.fields, bind.field);
}

/** A record's own value: a binding named `toString` must not reach the prototype. */
function own<T>(rec: Readonly<Record<string, T>> | undefined, key: string): T | undefined {
  return rec && Object.hasOwn(rec, key) ? rec[key] : undefined;
}

/** Copy for a key; an unknown key prints nothing. */
export const copyOf = (ctx: FaceCtx, key: string | undefined): string | undefined =>
  key === undefined ? undefined : (own(ctx.input.labels, key) ?? own(PRINT_LABELS, key));

/** The value if the guard lets it through; otherwise the slot is recorded as blanked. */
export function guarded(ctx: FaceCtx, id: string, value: string | undefined): string | undefined {
  if (value === undefined || value.trim() === '') return undefined;
  const ok = guard(value, ctx.input.credentials);
  if (ok === undefined) ctx.blank(id);
  return ok;
}

const cased = (s: string, c: 'upper' | 'lower' | 'none' | undefined) =>
  c === 'upper' ? s.toUpperCase() : c === 'lower' ? s.toLowerCase() : s;

/** Rotation group for a box laid out in its rotated frame. */
const turned = (rect: Rect, rotate: 90 | 270, items: SceneItem[]): SceneItem => ({
  type: 'group',
  x: rotate === 90 ? rect.x + rect.w : rect.x,
  y: rotate === 90 ? rect.y : rect.y + rect.h,
  rotate,
  items,
});

export const drawText: Draw = (ctx, p: Placed) => {
  const s = p.slot as SlotOf<'text'>;
  const raw = s.bind ? boundValue(ctx, s.bind) : copyOf(ctx, s.label);
  const joined = typeof raw === 'string' ? raw : raw?.join(', ');
  let value = guarded(ctx, s.id, joined);
  if (!value) return undefined;
  value = cased(value, s.case);
  if (s.maxChars && [...value].length > s.maxChars)
    value = `${[...value].slice(0, s.maxChars).join('').trimEnd()}…`;
  const rect = s.rotate ? { x: 0, y: 0, w: p.rect.h, h: p.rect.w } : p.rect;
  const set = setText({
    key: s.font,
    text: value,
    rect,
    size: s.size as [number, number],
    lines: s.lines ?? 1,
    ...(s.ls !== undefined ? { ls: s.ls } : {}),
    ...(s.align ? { align: s.align } : {}),
    ...(s.valign ? { valign: s.valign } : {}),
    colour: (pt) => textColour(ctx.palette, s.colour as Colour, pt),
  });
  if (!set) return undefined;
  ctx.lossy(set.lossy);
  if (!s.rotate) return { items: set.items, h: set.h };
  return { items: [turned(p.rect, s.rotate, set.items)], h: p.rect.h };
};

export const drawLines: Draw = (ctx, p: Placed) => {
  const s = p.slot as SlotOf<'lines'>;
  const raw = boundValue(ctx, s.bind);
  const entries = (typeof raw === 'string' ? raw.split('\n') : (raw ?? []))
    .map((e) => guarded(ctx, s.id, e.trim()))
    .filter((e): e is string => Boolean(e));
  if (entries.length === 0) return undefined;
  // Entries that each pass can still spell a credential between them: the whole list goes.
  if (entries.length > 1 && !guarded(ctx, s.id, entries.join(' '))) return undefined;
  const items: SceneItem[] = [];
  let y = p.rect.y;
  const label = copyOf(ctx, s.label);
  const heading = guarded(ctx, s.id, label);
  // A refused heading blanks the slot: its entries would print under a missing label.
  if (label?.trim() && !heading) return undefined;
  if (heading) {
    const set = setLabel(ctx, heading, { ...p.rect, y, h: p.rect.h });
    if (set) {
      items.push(...set.items);
      y += set.h + LABEL_GAP[ctx.stock];
    }
  }
  const mm = s.size * PT;
  const cap = Math.min(s.max ?? Number.POSITIVE_INFINITY, fitLines(p.rect.y + p.rect.h - y, mm));
  if (cap < 1) return items.length ? { items, h: y - p.rect.y } : undefined;
  let rows = entries.flatMap((e) => wrapText('regular', e, mm, p.rect.w));
  if (rows.length > cap)
    rows = [
      ...rows.slice(0, cap - 1),
      ellipsize('regular', rows.slice(cap - 1).join(' '), mm, p.rect.w),
    ];
  const set = place(
    {
      key: 'regular',
      text: '',
      rect: { ...p.rect, y, h: p.rect.y + p.rect.h - y },
      size: [s.size, s.size],
      lines: cap,
      colour: () => ctx.palette.ink,
    },
    s.size,
    rows,
    false,
  );
  ctx.lossy(entries.some((e) => fontRuns('regular', e).lossy));
  items.push(...set.items);
  return { items, h: y - p.rect.y + set.h };
};
