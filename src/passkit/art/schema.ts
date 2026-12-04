import { z } from 'zod';

/** Poster points on the 358x448 artwork canvas; @2x and @3x are derived. */
export const POSTER = { w: 358, h: 448 } as const;
/** Apple draws text in the header band and over the footer: a layer stays clear of both. */
export const POSTER_SAFE = { x: 16, y: 64, w: 326, h: 244 } as const;
/** A larger box would upscale the 270 px member photo past what posterizing hides. */
export const PHOTO_MAX = { w: 120, h: 150 } as const;

const pt = z.number().min(0).max(448);
const ink = z.union([
  z.enum(['foreground', 'label', 'background']),
  z.string().regex(/^#[0-9a-f]{6}$/i),
]);

export const photoLayerSchema = z
  .object({
    kind: z.literal('photo'),
    box: z.object({ x: pt, y: pt, w: pt.min(16), h: pt.min(16) }).strict(),
    mask: z.enum(['circle', 'rounded', 'arch']),
    radius: z.number().min(0).max(60).optional(),
    treatment: z.enum(['duotone', 'mono', 'natural']),
    ink: ink.optional(),
    levels: z.union([z.literal(8), z.literal(12), z.literal(16)]).optional(),
    ring: z
      .object({ ink, width: z.number().min(0.5).max(6) })
      .strict()
      .optional(),
    /** What the frame holds when the pass has no photo: the holder's initials, from this input. */
    fallback: z
      .object({
        kind: z.literal('initials'),
        input: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/),
      })
      .strict(),
  })
  .strict();

export const artManifestSchema = z
  .object({
    v: z.literal(1),
    /** Layers draw in order; P1 has one `photo` layer. */
    layers: z.array(photoLayerSchema).min(1).max(1),
    /** `auto`: a gradient under the header and footer text bands. Default `auto`. */
    scrim: z.enum(['auto', 'none']).optional(),
  })
  .strict();

export type ArtManifest = z.infer<typeof artManifestSchema>;
export type PhotoLayer = z.infer<typeof photoLayerSchema>;
