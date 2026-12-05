// Where the LiveCode lockup sits on poster art, and the rule that keeps it clear of Wallet's own
// drawing: the header row above and the native barcode plate, which floats with the content below.
import { z } from 'zod';
import { LC_WORD_BOX } from '../../generated/live-code-mark.ts';
import { POSTER, POSTER_ZONES } from './schema.ts';

export const LIVE_CODE_ANCHORS = ['top-right', 'top-left', 'top-centre'] as const;
export type LiveCodeAnchor = (typeof LIVE_CODE_ANCHORS)[number];

/** The lockup is Modules-only, so it starts where the mark switches from the Tick. */
export const LIVE_CODE_SIZE = { min: 16, max: 32, default: 22 } as const;

export const liveCodePlacementSchema = z
  .object({
    anchor: z.enum(LIVE_CODE_ANCHORS).default('top-right'),
    /** Poster points from the anchored edge (ignored by `top-centre`) and from the card top. */
    inset: z
      .object({
        x: z.number().min(0).max(POSTER.w).default(20),
        y: z.number().min(0).max(POSTER.h).default(68),
      })
      .strict()
      .default({ x: 20, y: 68 }),
    /** Lockup height in poster points. */
    size: z
      .number()
      .min(LIVE_CODE_SIZE.min)
      .max(LIVE_CODE_SIZE.max)
      .default(LIVE_CODE_SIZE.default),
  })
  .strict();

export type LiveCodePlacement = z.output<typeof liveCodePlacementSchema>;
/** The manifest's `liveCode` block as written: every field optional. */
export type LiveCodePlacementInput = z.input<typeof liveCodePlacementSchema>;

export const DEFAULT_LIVE_CODE_PLACEMENT: LiveCodePlacement = liveCodePlacementSchema.parse({});

export interface PosterBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The lockup's box in poster points. */
export function liveCodeBox(p: LiveCodePlacement): PosterBox {
  const h = p.size;
  const w = (LC_WORD_BOX.lockup / 24) * h;
  const x =
    p.anchor === 'top-left'
      ? p.inset.x
      : p.anchor === 'top-right'
        ? POSTER.w - p.inset.x - w
        : (POSTER.w - w) / 2;
  return { x, y: p.inset.y, w, h };
}

/** Clear space kept around Wallet's drawing, in poster points. */
export const LIVE_CODE_KEEP = 10;
/** The header row (logo, header fields) spans the card: y 20 to 58. */
export const HEADER_ROW = { top: 20, bottom: 58 } as const;
/** The native barcode plate's top floats from 116 (three-line name) to 226 (base). */
export const PLATE_FLOAT = { top: 116, bottom: 226 } as const;
/** Every position the plate (caption included) can take: x 100.7 to 257.3, y 116 to 384.4. */
export const PLATE_UNION: PosterBox = { x: 100.7, y: 116, w: 156.6, h: 268.4 };

/** Wallet's drawing the lockup must clear, each with the keep applied. */
export type LiveCodeClash = 'poster' | 'header' | 'plate' | 'footer';

const overlaps = (a: PosterBox, b: PosterBox, keep: number) =>
  a.x < b.x + b.w + keep &&
  b.x - keep < a.x + a.w &&
  a.y < b.y + b.h + keep &&
  b.y - keep < a.y + a.h;

/** What a placement collides with; empty when it is clear at every plate position. */
export function liveCodeClashes(p: LiveCodePlacement): LiveCodeClash[] {
  const box = liveCodeBox(p);
  const out: LiveCodeClash[] = [];
  if (box.x < 0 || box.y < 0 || box.x + box.w > POSTER.w || box.y + box.h > POSTER.h)
    out.push('poster');
  const header = POSTER_ZONES.header;
  if (box.y < HEADER_ROW.bottom + LIVE_CODE_KEEP || overlaps(box, header, 0)) out.push('header');
  if (overlaps(box, PLATE_UNION, LIVE_CODE_KEEP)) out.push('plate');
  if (overlaps(box, POSTER_ZONES.footer, 0)) out.push('footer');
  return out;
}
