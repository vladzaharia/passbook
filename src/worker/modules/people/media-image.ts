import { PORTRAIT_BYTES } from '../../../shared/contracts/person-portraits.ts';
import { UnavailableError, ValidationError } from '../../platform/errors.ts';
import { fromBase64, randomBytes, sha256Hex, toBase64 } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { memberPhotoPixels } from '../passes/member-photo-bytes.ts';
import { imagesFromBinding } from '../templates/images-binding.ts';
import { ImageInvalid } from '../templates/package/images.ts';
import { isPngInfo, parsePng } from '../templates/package/png.ts';

const invalid = () =>
  new ValidationError('Choose a valid PNG or JPEG photo.', [], 'PORTRAIT_INVALID');
const unavailable = () =>
  new UnavailableError('Photo processing is unavailable.', 'PORTRAIT_UNAVAILABLE');

export async function portraitPixels(ctx: ServiceContext, input: string) {
  const bytes = fromBase64(input);
  const images = imagesFromBinding(ctx.env.IMAGES, ctx.log);
  try {
    const info = await images.info?.(bytes);
    if (!info) throw unavailable();
    if (
      !['image/png', 'image/jpeg'].includes(info.format) ||
      info.width < 1 ||
      info.height < 1 ||
      info.width > 4096 ||
      info.height > 4096 ||
      info.width * info.height > 4_000_000
    )
      throw invalid();
    const png = await images.resize?.(bytes, 512, 512);
    if (!png) throw unavailable();
    const decoded = parsePng(png, 512 * 512);
    if (
      !isPngInfo(decoded) ||
      decoded.width > 512 ||
      decoded.height > 512 ||
      png.length > PORTRAIT_BYTES
    )
      throw invalid();
    return memberPhotoPixels(png);
  } catch (error) {
    if (error instanceof ImageInvalid) throw invalid();
    throw error;
  }
}

const parameters = (personId: string, id: string, iv: Uint8Array) => ({
  name: 'AES-GCM',
  iv: iv as BufferSource,
  additionalData: new TextEncoder().encode(JSON.stringify(['portrait', personId, id])),
});

async function keyOf(bytes: Uint8Array) {
  return crypto.subtle.importKey('raw', bytes as BufferSource, 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ]);
}

// The random key is stored only inside the existing encrypted field-version envelope.
export async function protectPixels(personId: string, id: string, pixels: Uint8Array) {
  const secret = randomBytes(32);
  const iv = randomBytes(12);
  const ciphertext = await crypto.subtle.encrypt(
    parameters(personId, id, iv),
    await keyOf(secret),
    pixels as BufferSource,
  );
  return {
    ciphertext,
    reference: JSON.stringify({
      key: toBase64(secret),
      iv: toBase64(iv),
      digest: await sha256Hex(pixels),
    }),
  };
}

export async function revealPixels(
  personId: string,
  id: string,
  reference: string,
  ciphertext: ArrayBuffer,
) {
  const payload = JSON.parse(reference) as { key: string; iv: string; digest: string };
  const pixels = new Uint8Array(
    await crypto.subtle.decrypt(
      parameters(personId, id, fromBase64(payload.iv)),
      await keyOf(fromBase64(payload.key)),
      ciphertext,
    ),
  );
  if ((await sha256Hex(pixels)) !== payload.digest) throw unavailable();
  return pixels;
}
