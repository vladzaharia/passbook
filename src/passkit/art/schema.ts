import { z } from 'zod';

/** Poster points on the 358x448 artwork canvas; @2x and @3x are derived. */
export const POSTER = { w: 358, h: 448 } as const;
/**
 * Where Apple draws text over the artwork, in poster points: the header fields top right, the code
 * lower right, the name and fields along the bottom. The scrim keeps these dark under any photo.
 */
export const POSTER_ZONES = {
  header: { x: 150, y: 12, w: 196, h: 52 },
  qr: { x: 202, y: 262, w: 144, h: 144 },
  footer: { x: 12, y: 316, w: 334, h: 120 },
} as const;

const pt = z.number().min(0).max(448);
const fadePt = z.number().min(0).max(240);
const ink = z.union([
  z.enum(['foreground', 'label', 'background']),
  z.string().regex(/^#[0-9a-f]{6}$/i),
]);

export const photoLayerSchema = z
  .object({
    kind: z.literal('photo'),
    /** Where the layer lives, in poster points. A box on the poster's edge bleeds off it. */
    box: z.object({ x: pt, y: pt, w: pt.min(16), h: pt.min(16) }).strict(),
    /** The shape of the layer's coverage; `fade` feathers each edge inward, in poster points. */
    mask: z
      .object({
        kind: z.enum(['rect', 'ellipse']),
        fade: z
          .object({ top: fadePt, right: fadePt, bottom: fadePt, left: fadePt })
          .partial()
          .strict()
          .optional(),
      })
      .strict(),
    /** Which part of the photo stays in frame when it is cropped to the box; 0..1, top-left origin. */
    anchor: z
      .object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) })
      .strict()
      .optional(),
    /**
     * The template's own line art. `over` with `opacity` above 0 smooths the art's gradients under the
     * layer and, with no photo, redraws its lines over the fallback; a photo hides them. `under`, or
     * opacity 0, leaves the art as it is. Opacity is an on/off switch, not a weight.
     */
    detail: z
      .object({ order: z.enum(['over', 'under']), opacity: z.number().min(0).max(1) })
      .strict()
      .optional(),
    /** Strongest coverage of the layer, 0..1. Default 0.92. */
    opacity: z.number().min(0.2).max(1).optional(),
    /**
     * How the photo is drawn. All keep the holder's natural colour on the face and make the rest of the
     * frame recede: `natural` dims and desaturates it, `tint` washes it in the `ink` colour, `warm` gives a
     * soft warm grade and a portrait-mode blur.
     */
    treatment: z.enum(['natural', 'tint', 'warm']),
    /** The `tint` treatment's colour. Default `label`. */
    ink: ink.optional(),
    /** What the layer holds when the pass has no photo: the holder's initials, from this input. */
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
    /** `auto`: a gradient under the header, code and footer text. Default `auto`. */
    scrim: z.enum(['auto', 'none']).optional(),
  })
  .strict();

/** The holder's head in the photo, normalised 0..1 with a top-left origin; frames the crop when known. */
export const focusSchema = z
  .object({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    w: z.number().min(0.02).max(1),
    h: z.number().min(0.02).max(1),
  })
  .strict()
  .refine((f) => f.x + f.w <= 1 && f.y + f.h <= 1, 'The focus box must sit inside the photo.');

export type Focus = z.infer<typeof focusSchema>;
export type ArtManifest = z.infer<typeof artManifestSchema>;
export type PhotoLayer = z.infer<typeof photoLayerSchema>;
