/** Fills, art, the logo plate and the holder photo, with the derived mono rules (02 1.7). */

import { greyContrast } from '../template/paper-ink.ts';
import { centred, inset, overlaps, type Rect } from './box.ts';
import type { Placed } from './frames.ts';
import { guarded, setText } from './layout-text.ts';
import { type Draw, type FaceCtx, PT } from './layout-types.ts';
import { cardFill, INK, PAPER, textColour } from './palette.ts';
import type { SceneItem } from './scene.ts';
import { STEPS } from './schema-base.ts';
import type { SlotOf, SlotType } from './schema-slots.ts';

/** Mono drawn by the engine: fills turn white with an ink outline, photos go grey. */
export const derivedMono = (ctx: FaceCtx): boolean =>
  ctx.mono && ctx.input.design.mono !== 'native';

const OUTLINE = 0.4;
const PHOTO_OUTLINE = 0.3;

/** A fill whose edges are the page's: its outline would only trace the card's own edge. */
function fullFace(r: Rect, page: Rect): boolean {
  const e = 1e-6;
  return (
    r.x <= page.x + e &&
    r.y <= page.y + e &&
    r.x + r.w >= page.x + page.w - e &&
    r.y + r.h >= page.y + page.h - e
  );
}

/** Card fills keep off pure black, except in mono, where ink is K only and must stay #000000. */
const fillOf = (ctx: FaceCtx, colour: string) => cardFill(colour, ctx.card && !ctx.mono);

export const drawFill: Draw = (ctx, p) => {
  const s = p.slot as SlotOf<'fill'>;
  const radius = s.radius !== undefined ? { radius: s.radius } : {};
  if (derivedMono(ctx)) {
    const edge = !s.bleed && s.role !== 'paper' && !fullFace(p.rect, ctx.page);
    const stroke = edge ? { stroke: { width: OUTLINE, role: INK } } : {};
    return { items: [{ type: 'rect', ...p.rect, fill: PAPER, ...radius, ...stroke }], h: p.rect.h };
  }
  const from = fillOf(ctx, ctx.palette[s.role]);
  // A K-only ribbon dithers any blend, so mono draws a gradient as its start colour.
  const fill =
    s.gradient && !ctx.mono
      ? { from, to: fillOf(ctx, ctx.palette[s.gradient.to]), angle: s.gradient.angle }
      : from;
  const stroke = s.stroke
    ? { stroke: { width: s.stroke.width, role: ctx.palette[s.stroke.role] } }
    : {};
  return { items: [{ type: 'rect', ...p.rect, fill, ...radius, ...stroke }], h: p.rect.h };
};

/** Slots that set text: art under them is protected. */
const TEXT_SLOTS = new Set<SlotType>([
  'text',
  'lines',
  'stack',
  'meta',
  'credit',
  'typed',
  'facts',
  'seat',
  'list',
  'chips',
]);

/**
 * The edge the protect fade runs to (02 Art): where the text over the art sits, along the art's short
 * side (a wide band fades top or bottom). No text over the art, no fade.
 */
function protectSide(ctx: FaceCtx, art: Rect): 'top' | 'bottom' | 'left' | 'right' | undefined {
  let area = 0;
  let cx = 0;
  let cy = 0;
  for (const p of ctx.slots.values()) {
    if (!TEXT_SLOTS.has(p.slot.type) || !overlaps(p.rect, art)) continue;
    const x0 = Math.max(p.rect.x, art.x);
    const x1 = Math.min(p.rect.x + p.rect.w, art.x + art.w);
    const y0 = Math.max(p.rect.y, art.y);
    const y1 = Math.min(p.rect.y + p.rect.h, art.y + art.h);
    const a = (x1 - x0) * (y1 - y0);
    area += a;
    cx += (a * (x0 + x1)) / 2;
    cy += (a * (y0 + y1)) / 2;
  }
  if (area <= 0) return undefined;
  if (art.w >= art.h) return cy / area < art.y + art.h / 2 ? 'top' : 'bottom';
  return cx / area < art.x + art.w / 2 ? 'left' : 'right';
}

/**
 * Template art by slot name; absent is the face's print art. A missing image draws nothing yet. Mono
 * drops art: on a K-only ribbon it would dither.
 */
export const drawArt: Draw = (ctx, p) => {
  const s = p.slot as SlotOf<'art'>;
  if (ctx.mono) return undefined;
  const name = s.slot ?? `print-${ctx.face === 'back' ? 'back' : 'front'}`;
  const ref = guarded(ctx, s.id, ctx.input.images?.art?.[name]);
  if (!ref) return undefined;
  const fade = s.protect ? protectSide(ctx, p.rect) : undefined;
  const focal = ctx.input.artFocus ?? s.focal;
  const item: SceneItem = {
    type: 'image',
    ...p.rect,
    ref,
    fit: 'cover',
    ...(focal ? { focal: { x: focal[0], y: focal[1] } } : {}),
    ...(s.opacity !== undefined ? { opacity: s.opacity } : {}),
    ...(fade ? { fade } : {}),
  };
  return { items: [item], h: p.rect.h };
};

/** Up to two initials of the org name. */
export const initials = (name: string): string =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => [...w][0]?.toUpperCase() ?? '')
    .join('');

const MIN_CONTRAST = 4.5;

/** The fill drawn under the logo's centre, as a colour: the last fill slot below it, else the page `bg`. */
function groundUnder(ctx: FaceCtx, p: Placed): string {
  const cx = p.rect.x + p.rect.w / 2;
  const cy = p.rect.y + p.rect.h / 2;
  let ground = ctx.palette.bg;
  let top = Number.NEGATIVE_INFINITY;
  for (const q of ctx.slots.values()) {
    if (q.slot.type !== 'fill' || q === p || q.z > p.z || (q.z === p.z && q.order > p.order))
      continue;
    const r = q.rect;
    if (cx < r.x || cx > r.x + r.w || cy < r.y || cy > r.y + r.h) continue;
    const rank = q.z * 1e6 + q.order;
    if (rank >= top) {
      top = rank;
      ground = ctx.palette[q.slot.role];
    }
  }
  return ground;
}

/** A bare logo's initials: `fg`, unless it cannot be read on what is drawn under it; then ink or paper. */
function bareInk(ctx: FaceCtx, p: Placed): string | undefined {
  const ground = groundUnder(ctx, p);
  if (greyContrast(ctx.palette.fg, ground) >= MIN_CONTRAST) return undefined;
  return greyContrast(INK, ground) >= greyContrast(PAPER, ground) ? INK : PAPER;
}

export const drawLogo: Draw = (ctx, p) => {
  const s = p.slot as SlotOf<'logo'>;
  if (ctx.input.logo === 'hide') return undefined;
  const mono = derivedMono(ctx);
  const side = Math.min(p.rect.w, p.rect.h);
  const plate: Rect = s.plate ? centred(p.rect, side, side) : p.rect;
  const items: SceneItem[] = [];
  if (s.plate) {
    const fill = mono ? PAPER : fillOf(ctx, ctx.palette[s.plate]);
    items.push({
      type: 'rect',
      ...plate,
      fill,
      radius: 0.22 * side,
      ...(mono ? { stroke: { width: OUTLINE, role: INK } } : {}),
    });
  }
  const ref = guarded(ctx, s.id, ctx.input.images?.logo);
  if (ref) {
    const box = s.plate ? inset(plate, 0.12 * side) : plate;
    items.push({
      type: 'image',
      ...box,
      ref,
      fit: 'contain',
      ...(mono ? { greyscale: true } : {}),
    });
    return { items, h: p.rect.h };
  }
  const raw = ctx.input.content.brand;
  const brand = guarded(ctx, s.id, raw);
  // A refused name blanks the whole slot: an empty plate would still mark where it was.
  if (raw.trim() && !brand) return undefined;
  const letters = brand ? guarded(ctx, s.id, initials(brand)) : undefined;
  if (!letters) return items.length ? { items, h: p.rect.h } : undefined;
  const role = s.plate === 'bg' || !s.plate ? 'fg' : 'ink';
  const ink = s.plate ? undefined : bareInk(ctx, p);
  const max = (STEPS as readonly number[]).filter((n) => n * PT <= side * 0.5).at(-1) ?? 6;
  const set = setText({
    key: 'bold',
    text: letters,
    rect: centred(plate, side, side),
    size: [max, Math.min(max, 6)],
    lines: 1,
    align: 'center',
    valign: 'middle',
    colour: (pt) => (mono ? INK : (ink ?? textColour(ctx.palette, role, pt))),
  });
  if (set) items.push(...set.items);
  return { items, h: p.rect.h };
};

type Shape = 'rounded' | 'circle' | 'square';

function shapeOf(ctx: FaceCtx, s: SlotOf<'photo'>): Shape {
  const v = typeof s.shape === 'string' ? s.shape : ctx.options[s.shape.option];
  return v === 'circle' || v === 'square' ? v : 'rounded';
}

export const drawPhoto: Draw = (ctx, p: Placed) => {
  const s = p.slot as SlotOf<'photo'>;
  const ref = guarded(ctx, s.id, ctx.input.images?.photo);
  if (!ref) return undefined;
  const shape = shapeOf(ctx, s);
  const side = Math.min(p.rect.w, p.rect.h);
  const box = shape === 'circle' ? centred(p.rect, side, side) : p.rect;
  const radius = shape === 'circle' ? side / 2 : shape === 'rounded' ? 0.08 * side : 0;
  if (!derivedMono(ctx))
    return {
      items: [
        { type: 'clip', ...box, radius, items: [{ type: 'image', ...box, ref, fit: 'cover' }] },
      ],
      h: p.rect.h,
    };
  // The outline runs inside the box and the image inside the outline, so neither hides the other.
  const ring = inset(box, PHOTO_OUTLINE / 2);
  const pic = inset(box, PHOTO_OUTLINE);
  const r = Math.max(0, radius - PHOTO_OUTLINE);
  return {
    items: [
      {
        type: 'rect',
        ...ring,
        fill: PAPER,
        radius: Math.max(0, radius - PHOTO_OUTLINE / 2),
        stroke: { width: PHOTO_OUTLINE, role: INK },
      },
      {
        type: 'clip',
        ...pic,
        radius: r,
        items: [{ type: 'image', ...pic, ref, fit: 'cover', greyscale: true }],
      },
    ],
    h: p.rect.h,
  };
};
