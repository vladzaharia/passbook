// Template art with the TrueTag on it (and the LiveCode mark when the pass also rolls), for templates
// without an art block. The LiveCode-only renders in render.ts stay as they are; these run only when the
// TrueTag is on.
import { sha1Hex } from '../sign/index.ts';
import { decodePng } from '../stamps/png.ts';
import type { Rgb } from './color.ts';
import { ART_COMPOSITOR_VERSION } from './compose.ts';
import { drawLiveCodeBadge, drawLiveCodeLockup, type LiveCodeArt } from './mark.ts';
import { liveCodeBox } from './placement.ts';
import {
  ART_BASE_MAX_PIXELS,
  ART_MAX_BYTES,
  encodeArt,
  encodeThumbnail,
  liveCodeGeometryKey,
  posterTrueTagBox,
  THUMBNAIL_MAX_PIXELS,
} from './render.ts';
import { POSTER } from './schema.ts';
import { drawTrueTag, drawTrueTagBadge, type TrueTagArt, trueTagGeometryKey } from './true-tag.ts';

/** A template's own poster artwork pair under the TrueTag, and the lockup when the pass rolls. */
export interface MarkedArtwork {
  /** PNG bytes of the template's `artwork@2x.png` and `artwork@3x.png`. */
  base: { 2: Uint8Array; 3: Uint8Array };
  liveCode: LiveCodeArt | null;
  trueTag: TrueTagArt;
}

/** Content key of a marked artwork: shared by every pass of a template with the same paint. */
export async function markedArtworkKey(req: MarkedArtwork): Promise<string> {
  return sha1Hex(
    new TextEncoder().encode(
      JSON.stringify([
        ART_COMPOSITOR_VERSION,
        'marks',
        await sha1Hex(req.base[2]),
        await sha1Hex(req.base[3]),
        req.liveCode,
        req.liveCode
          ? await liveCodeGeometryKey('lockup', liveCodeBox(req.liveCode.placement).h)
          : null,
        req.trueTag,
        await trueTagGeometryKey(),
      ]),
    ),
  );
}

/** One scale of the marked artwork as PNG, within the art's budget or the template image's own size. */
export function renderMarkedArtwork(req: MarkedArtwork, scale: 2 | 3): Uint8Array {
  const img = decodePng(req.base[scale], ART_BASE_MAX_PIXELS);
  if (req.liveCode) drawLiveCodeLockup(img, req.liveCode);
  drawTrueTag(img, img.width / POSTER.w, posterTrueTagBox(req.liveCode), req.trueTag.ink);
  return encodeArt(img, Math.max(ART_MAX_BYTES, req.base[scale].length));
}

/**
 * One scale of a legacy thumbnail with the TrueTag badge bottom-left, and the LiveCode badge
 * bottom-right when `liveCodeInk` is set. A thumbnail too small for both keeps only LiveCode's.
 */
export function renderMarkedThumbnail(
  png: Uint8Array,
  scale: 1 | 2 | 3,
  marks: { liveCodeInk?: Rgb | null; trueTag: TrueTagArt },
): Uint8Array {
  const img = decodePng(png, THUMBNAIL_MAX_PIXELS);
  if (marks.liveCodeInk) drawLiveCodeBadge(img, scale, marks.liveCodeInk);
  drawTrueTagBadge(img, scale, marks.trueTag);
  return encodeThumbnail(img, png.length);
}
