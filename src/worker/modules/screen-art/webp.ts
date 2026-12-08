/** Reads a WebP container in TS: dimensions, and whether it is animated or carries metadata chunks. */

export interface WebpInfo {
  width: number;
  height: number;
  animated: boolean;
  /** An EXIF or XMP chunk, or the matching VP8X flag. */
  metadata: boolean;
  /** A chunk outside the still-image set (VP8X, VP8, VP8L, ALPH, ICCP, and the ones above). */
  unknownChunk: boolean;
}

/** Chunks a stored still image may hold; metadata and animation chunks are named separately. */
const STILL_CHUNKS = new Set(['VP8X', 'VP8 ', 'VP8L', 'ALPH', 'ICCP']);

const VP8X_ANIMATION = 0x02;
const VP8X_XMP = 0x04;
const VP8X_EXIF = 0x08;

const tag = (bytes: Uint8Array, at: number): string =>
  String.fromCharCode(
    bytes[at] as number,
    bytes[at + 1] as number,
    bytes[at + 2] as number,
    bytes[at + 3] as number,
  );
const u32le = (bytes: Uint8Array, at: number): number =>
  ((bytes[at] as number) |
    ((bytes[at + 1] as number) << 8) |
    ((bytes[at + 2] as number) << 16) |
    ((bytes[at + 3] as number) << 24)) >>>
  0;
const u24le = (bytes: Uint8Array, at: number): number =>
  (bytes[at] as number) | ((bytes[at + 1] as number) << 8) | ((bytes[at + 2] as number) << 16);

export const isWebp = (bytes: Uint8Array): boolean =>
  bytes.length >= 12 && tag(bytes, 0) === 'RIFF' && tag(bytes, 8) === 'WEBP';

function frameSize(
  bytes: Uint8Array,
  type: string,
  at: number,
  length: number,
): [number, number] | null {
  if (
    type === 'VP8 ' &&
    length >= 10 &&
    bytes[at + 3] === 0x9d &&
    bytes[at + 4] === 0x01 &&
    bytes[at + 5] === 0x2a
  )
    return [
      (bytes[at + 6] as number) + (((bytes[at + 7] as number) & 0x3f) << 8),
      (bytes[at + 8] as number) + (((bytes[at + 9] as number) & 0x3f) << 8),
    ];
  if (type === 'VP8L' && length >= 5 && bytes[at] === 0x2f) {
    const bits = u32le(bytes, at + 1);
    return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
  }
  return null;
}

/** Walks every chunk. Returns null for anything that is not a well-formed WebP with a size. */
export function readWebp(bytes: Uint8Array): WebpInfo | null {
  if (!isWebp(bytes)) return null;
  if (u32le(bytes, 4) + 8 !== bytes.length) return null;
  let animated = false;
  let metadata = false;
  let unknownChunk = false;
  let size: [number, number] | null = null;
  let canvas: [number, number] | null = null;
  let at = 12;
  while (at + 8 <= bytes.length) {
    const type = tag(bytes, at);
    const length = u32le(bytes, at + 4);
    const body = at + 8;
    if (body + length > bytes.length) return null;
    if (!STILL_CHUNKS.has(type) && !['ANIM', 'ANMF', 'EXIF', 'XMP '].includes(type))
      unknownChunk = true;
    if (type === 'VP8X') {
      if (length < 10) return null;
      const flags = bytes[body] as number;
      if (flags & VP8X_ANIMATION) animated = true;
      if (flags & (VP8X_EXIF | VP8X_XMP)) metadata = true;
      canvas = [u24le(bytes, body + 4) + 1, u24le(bytes, body + 7) + 1];
    } else if (type === 'ANIM' || type === 'ANMF') animated = true;
    else if (type === 'EXIF' || type === 'XMP ') metadata = true;
    else size ??= frameSize(bytes, type, body, length);
    at = body + length + (length & 1);
  }
  const dims = canvas ?? size;
  if (!dims || dims[0] < 1 || dims[1] < 1) return null;
  return { width: dims[0], height: dims[1], animated, metadata, unknownChunk };
}
