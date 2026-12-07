import { isWebp, readWebp } from './webp.ts';

export type SniffedMime = 'image/jpeg' | 'image/png' | 'image/webp';

const PNG = [137, 80, 78, 71, 13, 10, 26, 10];

/** Magic bytes only. SVG, HTML and every other vector or text format read as null. */
export function sniffMime(bytes: Uint8Array): SniffedMime | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return 'image/jpeg';
  if (bytes.length >= 8 && PNG.every((value, at) => bytes[at] === value)) return 'image/png';
  if (isWebp(bytes)) return 'image/webp';
  return null;
}

/** A PNG with an `acTL` chunk before its first IDAT (APNG). */
function pngAnimated(bytes: Uint8Array): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 8;
  while (at + 12 <= bytes.length) {
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if (type === 'acTL') return true;
    if (type === 'IDAT' || type === 'IEND') return false;
    at += 12 + view.getUint32(at);
  }
  return false;
}

/** Animation read in TS, before any binding call. An unreadable WebP is not animated: the pipeline refuses it as invalid. */
export function isAnimatedImage(bytes: Uint8Array, mime: SniffedMime): boolean {
  if (mime === 'image/png') return pngAnimated(bytes);
  if (mime === 'image/webp') return readWebp(bytes)?.animated ?? false;
  return false;
}

/** Width and height from the file's own header (PNG IHDR, WebP); null for JPEG or anything unreadable. */
export function declaredSize(
  bytes: Uint8Array,
  mime: SniffedMime,
): { width: number; height: number } | null {
  if (mime === 'image/webp') return readWebp(bytes);
  if (mime !== 'image/png' || bytes.length < 24) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const isIhdr = String.fromCharCode(...bytes.subarray(12, 16)) === 'IHDR';
  return isIhdr ? { width: view.getUint32(16), height: view.getUint32(20) } : null;
}
