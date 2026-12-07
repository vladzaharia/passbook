import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { Pass } from '../passes/repo-map.ts';
import { memberPhoto } from '../passes/repo-member-photo.ts';
import { openPublicAsset, type PublicAsset } from '../public/service.ts';
import type { PaperFiles } from './paper.ts';
import { type ImageSource, MAX_DISTINCT_IMAGES } from './pdf-images-types.ts';
import { MAX_IMAGE_BYTES, PRINT_ART_MAX_BYTES } from './pdf-png.ts';
import type { RenderOptions } from './pdf-render.ts';
import { openPrintArt } from './print-art.ts';

/** PNGs by etag, so a bulk job reads a template's logo and art once, not once per pass. `null`: refused. */
export type ImageCache = Map<string, ImageSource | null>;

/** Reads a body, giving up past `max` bytes so a crafted file never fills the isolate. */
export async function readCapped(
  body: ReadableStream<Uint8Array>,
  max: number,
): Promise<Uint8Array | null> {
  const reader = body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
}

/** Opens one file of the pass's template. Print art opens only through `openPrintArt`, never the public opener. */
type Opener = (ctx: ServiceContext, pass: Pass, name: string) => Promise<PublicAsset>;

async function load(
  ctx: ServiceContext,
  pass: Pass,
  name: string,
  cache: ImageCache,
  maxBytes = MAX_IMAGE_BYTES,
  cap = MAX_DISTINCT_IMAGES,
  open: Opener = openPublicAsset,
): Promise<ImageSource | undefined> {
  try {
    const asset = await open(ctx, pass, name);
    // A member's photo is not the template's art; paper never prints it.
    const known = asset.memberPhoto ? null : cache.get(asset.etag);
    if (asset.memberPhoto || known !== undefined) {
      await asset.body.cancel();
      return known ?? undefined;
    }
    // Past the cap no further image is read: the PDF would leave it out anyway.
    if (cache.size >= cap) {
      await asset.body.cancel();
      cache.set(asset.etag, null);
      ctx.log.warn('prints.pdf_image_refused', { code: 'PRINT_PDF_IMAGE_LIMIT', passId: pass.id });
      return undefined;
    }
    const bytes = await readCapped(asset.body, maxBytes);
    if (!bytes) {
      cache.set(asset.etag, null);
      ctx.log.warn('prints.pdf_image_refused', {
        code: 'PRINT_PDF_IMAGE_INVALID',
        passId: pass.id,
      });
      return undefined;
    }
    const source = { id: asset.etag, bytes };
    cache.set(asset.etag, source);
    return source;
  } catch (error) {
    if (!(error instanceof AppError) || error.status >= 500) throw error;
    ctx.log.warn('prints.pdf_image_missing', { code: 'PRINT_PDF_IMAGE_MISSING', passId: pass.id });
    return undefined;
  }
}

/**
 * The member photo a print may draw: staff see any; a holder's link only the one the org put on
 * the pass (`include_in_pass`), so a photo kept for the door never reaches a holder's print.
 */
async function photoRow(ctx: ServiceContext, pass: Pass, audience: 'holder' | 'staff') {
  const row = await memberPhoto(ctx.env.DB, pass.orgId, pass.id);
  return row && (audience === 'staff' || row.include_in_pass === 1) ? row : null;
}

/**
 * The pass's own member photo, for a badge or ID. It is the holder's, never the template's art, so
 * it is not cached across passes. A missing or refused photo is left out; the sheet draws initials.
 */
export async function loadPhoto(
  ctx: ServiceContext,
  pass: Pass,
  audience: 'holder' | 'staff' = 'staff',
): Promise<ImageSource | undefined> {
  const row = await photoRow(ctx, pass, audience);
  if (!row) return undefined;
  const object = await ctx.env.BUCKET.get(row.r2_key);
  if (!object) {
    ctx.log.warn('prints.pdf_image_missing', { code: 'PRINT_PDF_IMAGE_MISSING', passId: pass.id });
    return undefined;
  }
  const bytes = await readCapped(object.body, MAX_IMAGE_BYTES);
  if (!bytes) {
    ctx.log.warn('prints.pdf_image_refused', { code: 'PRINT_PDF_IMAGE_INVALID', passId: pass.id });
    return undefined;
  }
  return { id: `photo:${row.sha1}`, bytes };
}

/** The template's print art, each file under the print-art cap; a missing one is left out and logged. */
async function loadPrint(
  ctx: ServiceContext,
  pass: Pass,
  files: PaperFiles,
  cache: ImageCache,
  cap: number,
): Promise<Record<string, ImageSource>> {
  const out: Record<string, ImageSource> = {};
  for (const [slot, name] of Object.entries(files.print ?? {})) {
    const source = await load(ctx, pass, name, cache, PRINT_ART_MAX_BYTES, cap, openPrintArt);
    if (source) out[slot] = source;
  }
  return out;
}

/** The logo, art and photo files of a print, as PNG bytes. A missing file is left out and logged. */
export async function loadImages(
  ctx: ServiceContext,
  pass: Pass,
  files: PaperFiles,
  cache: ImageCache = new Map(),
  audience: 'holder' | 'staff' = 'staff',
  withPrint = false,
  /** Distinct images the cache may hold; a bulk job lifts it and splits its parts by the budget instead. */
  cap = MAX_DISTINCT_IMAGES,
): Promise<{
  logo?: ImageSource;
  art?: ImageSource;
  photo?: ImageSource;
  print?: Record<string, ImageSource>;
}> {
  const [logo, art, photo, print] = await Promise.all([
    files.logo ? load(ctx, pass, files.logo, cache, MAX_IMAGE_BYTES, cap) : undefined,
    files.art ? load(ctx, pass, files.art, cache, PRINT_ART_MAX_BYTES, cap) : undefined,
    files.photo ? loadPhoto(ctx, pass, audience) : undefined,
    withPrint ? loadPrint(ctx, pass, files, cache, cap) : undefined,
  ]);
  return {
    ...(logo ? { logo } : {}),
    ...(art ? { art } : {}),
    ...(photo ? { photo } : {}),
    ...(print && Object.keys(print).length > 0 ? { print } : {}),
  };
}

/** The `onImageError` that logs a refused image with a stable code. */
export const logImageProblem =
  (ctx: ServiceContext): NonNullable<RenderOptions['onImageError']> =>
  (_id, reason) =>
    ctx.log.warn('prints.pdf_image_refused', {
      code: reason === 'limit' ? 'PRINT_PDF_IMAGE_LIMIT' : 'PRINT_PDF_IMAGE_INVALID',
    });

/**
 * The content identity (etag) of the logo and art, without reading their bytes: a replaced image
 * under the same name changes it, so a cached PDF made with the old one is not served.
 */
export async function imageIds(
  ctx: ServiceContext,
  pass: Pass,
  files: PaperFiles,
  audience: 'holder' | 'staff' = 'staff',
  withPrint = false,
): Promise<{ logo?: string; art?: string; photo?: string; print?: Record<string, string> }> {
  const id = async (
    name: string | undefined,
    open: Opener = openPublicAsset,
  ): Promise<string | undefined> => {
    if (!name) return undefined;
    try {
      const asset = await open(ctx, pass, name);
      await asset.body.cancel();
      return asset.memberPhoto ? 'member-photo' : asset.etag;
    } catch (error) {
      if (!(error instanceof AppError) || error.status >= 500) throw error;
      return 'missing';
    }
  };
  const printIds = async (): Promise<Record<string, string>> => {
    const entries = await Promise.all(
      Object.entries(files.print ?? {}).map(
        async ([slot, name]) => [slot, await id(name, openPrintArt)] as const,
      ),
    );
    return Object.fromEntries(entries.filter((e): e is [string, string] => e[1] !== undefined));
  };
  const [logo, art, photo, print] = await Promise.all([
    id(files.logo),
    id(files.art),
    files.photo
      ? photoRow(ctx, pass, audience).then((r) => (r ? `photo:${r.sha1}` : 'none'))
      : undefined,
    withPrint ? printIds() : undefined,
  ]);
  return {
    ...(logo ? { logo } : {}),
    ...(art ? { art } : {}),
    ...(photo ? { photo } : {}),
    ...(print && Object.keys(print).length > 0 ? { print } : {}),
  };
}
