import { sha1Hex } from '../sign/index.ts';
import { decodePng, encodePalettePng, type Rgba } from '../stamps/png.ts';
import { ART_COMPOSITOR_VERSION, type ArtColors, composeArtwork } from './compose.ts';
import { initialsOf } from './glyphs.ts';
import { quantize } from './quantize.ts';
import type { ArtManifest, Focus } from './schema.ts';

/** Poster artwork is 1074x1344 at @3x: 1.44 MP. */
export const ART_BASE_MAX_PIXELS = 1_500_000;
/** The member photo is 270x270; anything past this is not one. */
export const ART_PHOTO_MAX_PIXELS = 400_000;

export interface ArtRender {
  art: ArtManifest;
  colors: ArtColors;
  /** The holder's name, for the no-photo fallback's initials. Never stored or logged. */
  name: string;
  /** PNG bytes of the template's `artwork@2x.png` and `artwork@3x.png`. */
  base: { 2: Uint8Array; 3: Uint8Array };
  /** PNG bytes of the member photo; null draws the fallback. */
  photo: Uint8Array | null;
  /** The holder's head in the photo, normalised; absent crops by the layer's anchor. */
  focus?: Focus | null;
}

/** Content key of one render: changes with the compositor, the layer spec, the base art and the values drawn. */
export async function artKey(req: ArtRender): Promise<string> {
  const layer = req.art.layers[0];
  const letters = req.photo ? '' : initialsOf(req.name);
  return sha1Hex(
    new TextEncoder().encode(
      JSON.stringify([
        ART_COMPOSITOR_VERSION,
        req.art,
        req.colors,
        await sha1Hex(req.base[2]),
        await sha1Hex(req.base[3]),
        req.photo ? await sha1Hex(req.photo) : letters,
        layer?.fallback.kind,
        req.photo ? (req.focus ?? null) : null,
      ]),
    ),
  );
}

/**
 * Bytes one composed artwork may take: with the 270 px photo as its thumbnail and the template's other
 * images, the pass stays under Wallet's 400 KB.
 */
export const ART_MAX_BYTES = 230_000;
/** The photo thumbnail `ART_MAX_BYTES` leaves room for: a snapshot-like 270 px PNG. */
export const ART_PHOTO_ALLOWANCE = 140_000;

/** The art's byte limit for this request: a larger thumbnail takes its excess out of the art. */
export const artByteLimit = (req: ArtRender): number =>
  ART_MAX_BYTES - Math.max(0, (req.photo?.length ?? 0) - ART_PHOTO_ALLOWANCE);
/** Error diffusion from smoothest to smallest; less of it bands gradients but compresses better. */
const DAMPINGS = [0.8, 0.4, 0] as const;

export class ArtBudgetError extends Error {}

/** The artwork as a 256-colour paletted PNG within `limit`, dithered as far as the budget allows. */
export function encodeArt(img: Rgba, limit = ART_MAX_BYTES): Uint8Array {
  for (const damping of DAMPINGS) {
    const png = encodePalettePng(quantize(img, damping));
    if (png.length <= limit) return png;
  }
  throw new ArtBudgetError('The artwork is over its size budget.');
}

/**
 * The scales a render ships. A photo ships at @2x only: a 270 px photo has no detail past it, and @3x
 * would double the bytes. Wallet scales @2x up on @3x screens, and an override replaces every scale.
 */
export const artScales = (req: ArtRender): readonly (2 | 3)[] => (req.photo ? [2] : [2, 3]);

/** The member photo decoded once for every scale. Throws on bytes that are not a PNG within the limit. */
export const decodeArtPhoto = (req: ArtRender): Rgba | null =>
  req.photo ? decodePng(req.photo, ART_PHOTO_MAX_PIXELS) : null;

/** One scale of the composed artwork as PNG. Throws on a base that is not a PNG within the limit. */
export function renderArt(req: ArtRender, scale: 2 | 3, photo: Rgba | null): Uint8Array {
  const layer = req.art.layers[0];
  if (!layer) throw new Error('The art block has no layer.');
  return encodeArt(
    composeArtwork({
      base: decodePng(req.base[scale], ART_BASE_MAX_PIXELS),
      photo,
      focus: req.focus ?? null,
      layer,
      scrim: req.art.scrim !== 'none',
      colors: req.colors,
      initials: initialsOf(req.name),
    }),
    artByteLimit(req),
  );
}
