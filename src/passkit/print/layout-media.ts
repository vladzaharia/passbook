/** Fills, art, the logo plate and the holder photo, with the derived mono rules (02 1.7). */
import { centred, inset, type Rect } from './box.ts';
import type { Placed } from './frames.ts';
import { guarded, setText } from './layout-text.ts';
import { type Draw, type FaceCtx, PT } from './layout-types.ts';
import { cardFill, INK, PAPER, textColour } from './palette.ts';
import type { SceneItem } from './scene.ts';
import { STEPS } from './schema-base.ts';
import type { SlotOf } from './schema-slots.ts';

/** Mono drawn by the engine: fills turn white with an ink outline, art drops, photos go grey. */
export const derivedMono = (ctx: FaceCtx): boolean =>
  ctx.mono && ctx.input.design.mono !== 'native';

const OUTLINE = 0.4;
const PHOTO_OUTLINE = 0.3;

export const drawFill: Draw = (ctx, p) => {
  const s = p.slot as SlotOf<'fill'>;
  const radius = s.radius !== undefined ? { radius: s.radius } : {};
  if (derivedMono(ctx)) {
    const stroke = s.bleed ? {} : { stroke: { width: OUTLINE, role: INK } };
    return { items: [{ type: 'rect', ...p.rect, fill: PAPER, ...radius, ...stroke }], h: p.rect.h };
  }
  const from = cardFill(ctx.palette[s.role], ctx.card);
  const fill = s.gradient
    ? { from, to: cardFill(ctx.palette[s.gradient.to], ctx.card), angle: s.gradient.angle }
    : from;
  const stroke = s.stroke
    ? { stroke: { width: s.stroke.width, role: ctx.palette[s.stroke.role] } }
    : {};
  return { items: [{ type: 'rect', ...p.rect, fill, ...radius, ...stroke }], h: p.rect.h };
};

/** Template art by slot name; absent is the face's print art. A missing image draws nothing yet. */
export const drawArt: Draw = (ctx, p) => {
  const s = p.slot as SlotOf<'art'>;
  if (derivedMono(ctx)) return undefined;
  const name = s.slot ?? `print-${ctx.face === 'back' ? 'back' : 'front'}`;
  const ref = guarded(ctx, s.id, ctx.input.images?.art?.[name]);
  if (!ref) return undefined;
  const item: SceneItem = {
    type: 'image',
    ...p.rect,
    ref,
    fit: 'cover',
    ...(s.focal ? { focal: { x: s.focal[0], y: s.focal[1] } } : {}),
    ...(s.opacity !== undefined ? { opacity: s.opacity } : {}),
    ...(s.protect ? { fade: 'bottom' as const } : {}),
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

export const drawLogo: Draw = (ctx, p) => {
  const s = p.slot as SlotOf<'logo'>;
  const mono = derivedMono(ctx);
  const side = Math.min(p.rect.w, p.rect.h);
  const plate: Rect = s.plate ? centred(p.rect, side, side) : p.rect;
  const items: SceneItem[] = [];
  if (s.plate) {
    const fill = mono ? PAPER : cardFill(ctx.palette[s.plate], ctx.card);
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
  const max = (STEPS as readonly number[]).filter((n) => n * PT <= side * 0.5).at(-1) ?? 6;
  const set = setText({
    key: 'bold',
    text: letters,
    rect: centred(plate, side, side),
    size: [max, Math.min(max, 6)],
    lines: 1,
    align: 'center',
    valign: 'middle',
    colour: (pt) => (mono ? INK : textColour(ctx.palette, role, pt)),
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
