import { sha1Hex } from '../sign/index.ts';
import { decodePng, encodePng } from '../stamps/png.ts';
import { ART_COMPOSITOR_VERSION, type ArtColors, composeArtwork } from './compose.ts';
import { initialsOf } from './glyphs.ts';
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

/** One scale of the composed artwork as PNG. Throws on bytes that are not a PNG within the limits. */
export function renderArt(req: ArtRender, scale: 2 | 3): Uint8Array {
  const layer = req.art.layers[0];
  if (!layer) throw new Error('The art block has no layer.');
  const photo = req.photo ? decodePng(req.photo, ART_PHOTO_MAX_PIXELS) : null;
  const composed = composeArtwork({
    base: decodePng(req.base[scale], ART_BASE_MAX_PIXELS),
    photo,
    focus: req.focus ?? null,
    layer,
    scrim: req.art.scrim !== 'none',
    colors: req.colors,
    initials: initialsOf(req.name),
  });
  return encodePng(composed);
}
