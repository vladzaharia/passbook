import { liveCodeSvg } from '../../shared/live-code-mark.ts';
import { sha1Hex } from '../sign/index.ts';
import { decodePng, encodePalettePng, encodePng, type Rgba } from '../stamps/png.ts';
import type { Rgb } from './color.ts';
import { ART_COMPOSITOR_VERSION, type ArtColors, composeArtwork } from './compose.ts';
import { initialsOf } from './glyphs.ts';
import { drawLiveCodeBadge, drawLiveCodeLockup, type LiveCodeArt } from './mark.ts';
import { liveCodeBox } from './placement.ts';
import { quantize } from './quantize.ts';
import { type ArtManifest, type Focus, POSTER } from './schema.ts';
import { drawTrueTag, type TrueTagArt, trueTagBox, trueTagGeometryKey } from './true-tag.ts';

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
  /** The LiveCode lockup drawn over the composed art; absent or null draws none. */
  liveCode?: LiveCodeArt | null;
  /** The TrueTag mark beside the lockup; absent or null draws none and leaves the key as it was. */
  trueTag?: TrueTagArt | null;
}

/**
 * A hash of the mark's shape nodes at one size, so a geometry change in the shared mark changes every
 * key that draws it, with or without a compositor bump.
 */
export const liveCodeGeometryKey = (form: 'mark' | 'lockup', size: number): Promise<string> =>
  sha1Hex(
    new TextEncoder().encode(
      JSON.stringify(liveCodeSvg({ form, tone: 'mono', state: 'open', size })),
    ),
  );

const lockupGeometry = (mark: LiveCodeArt | null | undefined) =>
  mark ? liveCodeGeometryKey('lockup', liveCodeBox(mark.placement).h) : null;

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
        req.liveCode ?? null,
        await lockupGeometry(req.liveCode),
        ...(req.trueTag ? ['true-tag', req.trueTag, await trueTagGeometryKey()] : []),
      ]),
    ),
  );
}

/** The TrueTag's box on poster art: beside the lockup when there is one. */
export const posterTrueTagBox = (liveCode: LiveCodeArt | null | undefined) =>
  trueTagBox(liveCode ? liveCodeBox(liveCode.placement) : null);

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

/** Logged by the caller when a lockup was left off composed art to keep it within budget. */
export const LIVE_CODE_DROPPED = 'PASS_ART_LIVE_CODE_DROPPED';
/** Logged by the caller when the TrueTag was left off composed art to keep it within budget. */
export const TRUE_TAG_DROPPED = 'PASS_ART_TRUE_TAG_DROPPED';

/**
 * One scale of the composed artwork as PNG. Throws on a base that is not a PNG within the limit. The
 * lockup never costs a holder their art: when only it breaks the budget, the art ships without it and
 * `dropped` hears `LIVE_CODE_DROPPED` once for the caller to log (`TRUE_TAG_DROPPED` when only the
 * TrueTag was drawn).
 */
export function renderArt(
  req: ArtRender,
  scale: 2 | 3,
  photo: Rgba | null,
  dropped?: (code: typeof LIVE_CODE_DROPPED | typeof TRUE_TAG_DROPPED) => void,
): Uint8Array {
  const layer = req.art.layers[0];
  if (!layer) throw new Error('The art block has no layer.');
  const tagBox = req.trueTag ? posterTrueTagBox(req.liveCode) : null;
  const img = composeArtwork({
    base: decodePng(req.base[scale], ART_BASE_MAX_PIXELS),
    photo,
    focus: req.focus ?? null,
    layer,
    scrim: req.art.scrim !== 'none',
    colors: req.colors,
    initials: initialsOf(req.name),
    evenHead: tagBox !== null && tagBox.x < POSTER.w / 2,
  });
  const limit = artByteLimit(req);
  if (!req.liveCode && !req.trueTag) return encodeArt(img, limit);
  const plain = img.data.slice();
  if (req.liveCode) drawLiveCodeLockup(img, req.liveCode);
  if (req.trueTag && tagBox) drawTrueTag(img, img.width / POSTER.w, tagBox, req.trueTag.ink);
  try {
    return encodeArt(img, limit);
  } catch (error) {
    if (!(error instanceof ArtBudgetError)) throw error;
    dropped?.(req.liveCode ? LIVE_CODE_DROPPED : TRUE_TAG_DROPPED);
    return encodeArt({ ...img, data: plain }, limit);
  }
}

/** Poster artwork without an art block (the template's own `artwork` images) under the lockup. */
export interface LiveCodeArtwork {
  /** PNG bytes of the template's `artwork@2x.png` and `artwork@3x.png`. */
  base: { 2: Uint8Array; 3: Uint8Array };
  mark: LiveCodeArt;
}

/** Content key of a lockup-only artwork: shared by every pass of a template with the same paint. */
export async function liveCodeArtworkKey(req: LiveCodeArtwork): Promise<string> {
  return sha1Hex(
    new TextEncoder().encode(
      JSON.stringify([
        ART_COMPOSITOR_VERSION,
        'live-code',
        await sha1Hex(req.base[2]),
        await sha1Hex(req.base[3]),
        req.mark,
        await lockupGeometry(req.mark),
      ]),
    ),
  );
}

/**
 * One scale of a template's own poster artwork with the lockup drawn on it, as PNG within budget. The
 * budget is the art's, or the template image's own size when larger: the variant replaces that image.
 */
export function renderLiveCodeArtwork(req: LiveCodeArtwork, scale: 2 | 3): Uint8Array {
  const img = decodePng(req.base[scale], ART_BASE_MAX_PIXELS);
  drawLiveCodeLockup(img, req.mark);
  return encodeArt(img, Math.max(ART_MAX_BYTES, req.base[scale].length));
}

/** A legacy front's thumbnail is at most 90x90 pt: 270 px at @3x. */
export const THUMBNAIL_MAX_PIXELS = 270 * 270;

export const opaque = (img: Rgba): boolean => {
  for (let i = 3; i < img.data.length; i += 4) if (img.data[i] !== 255) return false;
  return true;
};

/**
 * One scale of a legacy thumbnail with the LiveCode badge in its bottom-right corner. `scale` is the
 * image's @ scale (1, 2 or 3). Full colour when that is no larger than the input (a thumbnail is often a
 * photo); else an opaque thumbnail is paletted, the smallest encoding, within `ART_PHOTO_ALLOWANCE`.
 */
export function renderLiveCodeThumbnail(png: Uint8Array, scale: 1 | 2 | 3, ink: Rgb): Uint8Array {
  const img = decodePng(png, THUMBNAIL_MAX_PIXELS);
  drawLiveCodeBadge(img, scale, ink);
  return encodeThumbnail(img, png.length);
}

/** A badged thumbnail as PNG: full colour, or paletted when smaller and opaque; `inputBytes` is the source's. */
export function encodeThumbnail(img: Rgba, inputBytes: number): Uint8Array {
  let best = encodePng(img);
  const cap = Math.min(inputBytes, ART_PHOTO_ALLOWANCE);
  // The paletted encoder writes no alpha, so a thumbnail with transparency stays full colour.
  if (best.length > cap && opaque(img))
    for (const damping of DAMPINGS) {
      const indexed = encodePalettePng(quantize(img, damping));
      if (indexed.length < best.length) best = indexed;
      if (best.length <= cap) break;
    }
  if (best.length > ART_PHOTO_ALLOWANCE)
    throw new ArtBudgetError('The thumbnail is over its size budget.');
  return best;
}
