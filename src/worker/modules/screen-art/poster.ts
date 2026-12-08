import {
  SCREEN_ART_LIMITS,
  ScreenArtPosterUploadFactsSchema,
} from '../../../shared/contracts/screen-art.ts';
import { POSTER_MESSAGES } from '../../../shared/copy/screen-art.ts';
import { UnavailableError, ValidationError } from '../../platform/errors.ts';
import type { Logger } from '../../platform/log.ts';
import type { ScreenArtImages } from './ports.ts';
import { declaredSize, isAnimatedImage, sniffMime } from './sniff.ts';
import { readWebp } from './webp.ts';

const LIMITS = SCREEN_ART_LIMITS.poster;
/** 9412: not an image. 9520: unsupported or corrupt input. */
const INVALID_IMAGE = new Set([9412, 9520]);
const QUALITY = 82;
const RETRY_QUALITY = 70;

type ImageCode = keyof typeof POSTER_MESSAGES;
const refuse = (code: ImageCode) => new ValidationError(POSTER_MESSAGES[code], [], code);

export interface ProcessedPoster {
  bytes: Uint8Array;
  width: number;
  height: number;
}

/** The first refusal named by the contract's facts schema, in the order a person would fix them. */
const ORDER: ImageCode[] = [
  'IMAGE_FORMAT',
  'IMAGE_BYTES',
  'IMAGE_INVALID',
  'IMAGE_SIZE',
  'IMAGE_ASPECT',
];

function checkFacts(facts: {
  contentType: string;
  bytes: number;
  width: number;
  height: number;
}): void {
  const parsed = ScreenArtPosterUploadFactsSchema.safeParse(facts);
  if (parsed.success) return;
  const codes = new Set(parsed.error.issues.map((issue) => issue.message));
  throw refuse(ORDER.find((code) => codes.has(code)) ?? 'IMAGE_INVALID');
}

/**
 * Binding errors: 9412 and 9520 are the image's fault; anything else is an outage, never a 500.
 * Other input-caused codes are not documented for this binding: add them to INVALID_IMAGE when seen.
 */
function bindingError(log: Logger, op: string, error: unknown): never {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === 'number' && INVALID_IMAGE.has(code)) throw refuse('IMAGE_INVALID');
  log.error('screen_art.binding_failed', {
    code: 'SCREEN_ART_BINDING_FAILED',
    op,
    bindingCode: typeof code === 'number' ? code : undefined,
  });
  throw new UnavailableError(POSTER_MESSAGES.SCREEN_ART_UNAVAILABLE, 'SCREEN_ART_UNAVAILABLE');
}

/** The output is the only thing stored, so it is read again here and never assumed clean. */
function verifyOutput(out: Uint8Array): ProcessedPoster {
  const info = readWebp(out);
  if (!info || info.animated || info.metadata || info.unknownChunk) throw refuse('IMAGE_INVALID');
  if (info.width > LIMITS.storedMaxSide || info.height > LIMITS.storedMaxSide)
    throw refuse('IMAGE_INVALID');
  return { bytes: out, width: info.width, height: info.height };
}

/**
 * Poster pipeline: magic bytes and animation in TS (no binding call for SVG, HTML or an animation),
 * `info()` for sides, a WebP re-encode (a second try at lower quality when over the stored cap), then
 * a TS check of the output.
 */
export async function processPoster(
  input: Uint8Array,
  images: ScreenArtImages,
  log: Logger,
): Promise<ProcessedPoster> {
  const mime = sniffMime(input);
  if (!mime) throw refuse('IMAGE_FORMAT');
  if (input.length > LIMITS.maxUploadBytes) throw refuse('IMAGE_BYTES');
  if (mime === 'image/webp' && !readWebp(input)) throw refuse('IMAGE_INVALID');
  if (isAnimatedImage(input, mime)) throw refuse('IMAGE_ANIMATED');

  const info = await images.info(input).catch((error) => bindingError(log, 'info', error));
  if (info.animated) throw refuse('IMAGE_ANIMATED');
  if (info.format !== mime) throw refuse('IMAGE_INVALID');
  // The binding's header read must agree with ours, so the pixel guard does not rest on one parser.
  const own = declaredSize(input, mime);
  if (own && (own.width !== info.width || own.height !== info.height))
    throw refuse('IMAGE_INVALID');
  checkFacts({ contentType: mime, bytes: input.length, width: info.width, height: info.height });

  const encode = (quality: number) =>
    images
      .toWebp(input, { maxSide: LIMITS.storedMaxSide, quality })
      .catch((error) => bindingError(log, 'transform', error));
  let out = await encode(QUALITY);
  if (out.length > LIMITS.storedMaxBytes) out = await encode(RETRY_QUALITY);
  if (out.length > LIMITS.storedMaxBytes) throw refuse('IMAGE_BYTES');
  return verifyOutput(out);
}
