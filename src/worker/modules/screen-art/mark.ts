import {
  SCREEN_ART_LIMITS,
  ScreenArtMarkUploadFactsSchema,
} from '../../../shared/contracts/screen-art.ts';
import { MARK_MESSAGES } from '../../../shared/copy/screen-art.ts';
import { ValidationError } from '../../platform/errors.ts';
import type { Logger } from '../../platform/log.ts';
import { isAnimatedPng, isPngInfo, parsePng } from '../templates/package/png.ts';
import type { ScreenArtImages } from './ports.ts';
import { sniffMime } from './sniff.ts';

const LIMITS = SCREEN_ART_LIMITS.mark;
const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
/** Colour types with an alpha channel: grey+alpha and RGBA. */
const ALPHA_TYPES = new Set([4, 6]);

type ImageCode = keyof typeof MARK_MESSAGES;
const refuse = (code: ImageCode) => new ValidationError(MARK_MESSAGES[code], [], code);

export interface ProcessedMark {
  bytes: Uint8Array;
  width: number;
  height: number;
}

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
  const parsed = ScreenArtMarkUploadFactsSchema.safeParse(facts);
  if (parsed.success) return;
  const codes = new Set(parsed.error.issues.map((issue) => issue.message));
  throw refuse(ORDER.find((code) => codes.has(code)) ?? 'IMAGE_INVALID');
}

const u32 = (bytes: Uint8Array, at: number) =>
  (((bytes[at] as number) << 24) |
    ((bytes[at + 1] as number) << 16) |
    ((bytes[at + 2] as number) << 8) |
    (bytes[at + 3] as number)) >>>
  0;

/**
 * The image rebuilt from its own chunks: signature, IHDR, then PLTE and tRNS when present, every
 * IDAT in order and IEND. Anything after IEND and every other chunk is dropped. The input was read
 * by `parsePng` first (lengths and CRCs); a second IHDR is refused here.
 */
export function rebuildPng(bytes: Uint8Array): { bytes: Uint8Array; transparency: boolean } {
  let header: Uint8Array | undefined;
  let palette: Uint8Array | undefined;
  let trns: Uint8Array | undefined;
  const data: Uint8Array[] = [];
  let at = 8;
  while (at + 12 <= bytes.length) {
    const length = u32(bytes, at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const end = at + 12 + length;
    if (end > bytes.length) throw refuse('IMAGE_INVALID');
    const whole = bytes.subarray(at, end);
    if (type === 'IHDR') {
      if (header) throw refuse('IMAGE_INVALID');
      header = whole;
    } else if (type === 'PLTE') palette ??= whole;
    else if (type === 'tRNS') trns ??= whole;
    else if (type === 'IDAT') data.push(whole);
    at = end;
    if (type === 'IEND') break;
  }
  if (!header || data.length === 0) throw refuse('IMAGE_INVALID');
  const iend = new Uint8Array([0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]);
  const parts = [new Uint8Array(SIGNATURE), header, palette, trns, ...data, iend].filter(
    (part): part is Uint8Array => part !== undefined,
  );
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let to = 0;
  for (const part of parts) {
    out.set(part, to);
    to += part.length;
  }
  return { bytes: out, transparency: trns !== undefined };
}

/** Reads and rebuilds `bytes`; refuses a malformed, animated or opaque image. */
function readMark(bytes: Uint8Array, maxPixels: number): ProcessedMark & { rebuilt: Uint8Array } {
  const info = parsePng(bytes, maxPixels);
  if (!isPngInfo(info))
    throw refuse(/dimensions/.test(info.error) ? 'IMAGE_SIZE' : 'IMAGE_INVALID');
  if (isAnimatedPng(bytes)) throw refuse('IMAGE_ANIMATED');
  const { bytes: rebuilt, transparency } = rebuildPng(bytes);
  if (!ALPHA_TYPES.has(info.colorType) && !transparency) throw refuse('IMAGE_NO_ALPHA');
  return { bytes, rebuilt, width: info.width, height: info.height };
}

/**
 * Any binding failure on a mark reads as an unreadable image: the input was already vetted in TS, so
 * a failure here is the image's. The code is logged, never the bytes.
 */
function bindingError(log: Logger, op: string, error: unknown): never {
  const code = (error as { code?: unknown } | null)?.code;
  log.error('screen_art.binding_failed', {
    code: 'SCREEN_ART_BINDING_FAILED',
    op,
    bindingCode: typeof code === 'number' ? code : undefined,
  });
  throw refuse('IMAGE_INVALID');
}

/**
 * Mark pipeline: PNG magic, size, animation and alpha in TS; the image rebuilt from its chunks; the
 * binding reads the rebuilt image and scales it to the stored size; the output is read and rebuilt
 * again, and only that is stored.
 */
export async function processMark(
  input: Uint8Array,
  images: ScreenArtImages,
  log: Logger,
): Promise<ProcessedMark> {
  if (input.length > LIMITS.maxUploadBytes) throw refuse('IMAGE_BYTES');
  if (sniffMime(input) !== 'image/png') throw refuse('IMAGE_FORMAT');
  const read = readMark(input, LIMITS.maxPixels);
  checkFacts({
    contentType: 'image/png',
    bytes: input.length,
    width: read.width,
    height: read.height,
  });

  const info = await images.info(read.rebuilt).catch((error) => bindingError(log, 'info', error));
  if (info.animated || info.format !== 'image/png') throw refuse('IMAGE_INVALID');
  if (info.width !== read.width || info.height !== read.height) throw refuse('IMAGE_INVALID');
  const scaled = await images
    .toPng(read.rebuilt, { maxSide: LIMITS.storedMaxSide })
    .catch((error) => bindingError(log, 'transform', error));

  let out: ReturnType<typeof readMark>;
  try {
    out = readMark(scaled, LIMITS.storedMaxSide * LIMITS.storedMaxSide);
  } catch {
    // The input passed; a bad output is the encoder's, so it reads as an unreadable image.
    throw refuse('IMAGE_INVALID');
  }
  if (out.width > LIMITS.storedMaxSide || out.height > LIMITS.storedMaxSide)
    throw refuse('IMAGE_INVALID');
  if (out.rebuilt.length > LIMITS.storedMaxBytes) throw refuse('IMAGE_BYTES');
  return { bytes: out.rebuilt, width: out.width, height: out.height };
}
