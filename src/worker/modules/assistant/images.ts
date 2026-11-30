import type { DraftAsset } from '../../../shared/designer-ops/doc.ts';
import { readPng, toBase64 } from '../../../shared/designer-ops/images.ts';
import { NotFoundError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { imagesFromBinding } from '../templates/images-binding.ts';
import { ownerTag, type RunOwner } from './owner.ts';
import {
  claimImage,
  countUnclaimed,
  deleteImageRows,
  getFreeImage,
  type ImageRow,
  insertImage,
  runImageRows,
} from './repo-images.ts';

export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_UNCLAIMED = 6;
/** The longest side accepted, so a tiny file cannot declare a huge decode. */
export const MAX_IMAGE_SIDE = 4096;
/** D13: the model sees the image no larger than this. */
const MODEL_SIDE = 768;

const bad = (message: string, code: string) =>
  new ValidationError(message, [{ path: 'imageAssetIds', message, code }], code);

/** Decodes the upload and keeps it in R2 for the owner. PNG only: the pass slots take nothing else. */
export async function uploadImage(
  ctx: ServiceContext,
  orgId: string,
  owner: RunOwner,
  base64: string,
): Promise<{ id: string; width: number; height: number; size: number }> {
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  } catch {
    throw bad('The image is not valid base64.', 'AI_IMAGE_INVALID');
  }
  if (bytes.length > MAX_IMAGE_BYTES)
    throw bad('The image is over 2 MB. Use a smaller one.', 'AI_IMAGE_TOO_LARGE');
  const png = readPng(bytes);
  if (!png) throw bad('Use a PNG file.', 'AI_IMAGE_TYPE');
  if (png.width > MAX_IMAGE_SIDE || png.height > MAX_IMAGE_SIDE)
    throw bad(
      `The image is over ${MAX_IMAGE_SIDE} px on a side. Use a smaller one.`,
      'AI_IMAGE_DIMENSIONS',
    );
  const tag = ownerTag(owner);
  if ((await countUnclaimed(ctx.env.DB, orgId, tag)) >= MAX_UNCLAIMED)
    throw bad('Too many unused images. Start a run with them first.', 'AI_IMAGE_TOO_MANY');
  const id = ctx.ids.id();
  const r2Key = `assistant-images/${orgId}/${id}.png`;
  // The row first: an object with no row is one the sweep cannot name, a row with no object is dropped by it.
  await insertImage(
    ctx.env.DB,
    {
      id,
      org_id: orgId,
      owner: tag,
      run_id: null,
      r2_key: r2Key,
      width: png.width,
      height: png.height,
      size: bytes.length,
    },
    ctx.clock.now(),
  );
  try {
    await ctx.env.BUCKET.put(r2Key, bytes);
  } catch (error) {
    await deleteImageRows(ctx.env.DB, [id]);
    throw error;
  }
  return { id, width: png.width, height: png.height, size: bytes.length };
}

/** Checks every id is the owner's own unused image of the org. A foreign or used one is as absent as a missing one. */
export async function checkImages(
  ctx: ServiceContext,
  orgId: string,
  owner: RunOwner,
  ids: readonly string[],
): Promise<ImageRow[]> {
  if (new Set(ids).size !== ids.length)
    throw bad('Each image can be added once.', 'AI_IMAGE_DUPLICATE');
  const rows: ImageRow[] = [];
  for (const id of ids) {
    const row = await getFreeImage(ctx.env.DB, orgId, ownerTag(owner), id);
    if (!row) throw new NotFoundError('Image not found.', 'AI_IMAGE_NOT_FOUND');
    rows.push(row);
  }
  return rows;
}

export async function claimImages(
  ctx: ServiceContext,
  orgId: string,
  runId: string,
  rows: readonly ImageRow[],
): Promise<void> {
  for (const row of rows) await claimImage(ctx.env.DB, orgId, runId, row.id);
}

export interface RunImage {
  name: string;
  asset: DraftAsset;
  /** What the model sees: PNG, at most 768 px when the Images binding can shrink it. */
  modelBase64: string;
}

/** The run's own images, in upload order: `image1.png`, `image2.png`. Ops point at them by that name. */
export async function loadRunImages(
  ctx: ServiceContext,
  orgId: string,
  runId: string,
): Promise<RunImage[]> {
  const rows = await runImageRows(ctx.env.DB, orgId, runId);
  const tools = imagesFromBinding(ctx.env.IMAGES, ctx.log);
  const out: RunImage[] = [];
  for (const [i, row] of rows.entries()) {
    const object = await ctx.env.BUCKET.get(row.r2_key);
    if (!object) continue;
    const bytes = new Uint8Array(await object.arrayBuffer());
    const name = `image${i + 1}.png`;
    const longest = Math.max(row.width, row.height);
    const small =
      longest > MODEL_SIDE
        ? await tools.resize?.(
            bytes,
            Math.round((row.width * MODEL_SIDE) / longest),
            Math.round((row.height * MODEL_SIDE) / longest),
          )
        : null;
    out.push({
      name,
      asset: {
        name,
        slot: 'logo',
        scale: 2,
        size: bytes.length,
        width: row.width,
        height: row.height,
        upload: toBase64(bytes),
      },
      modelBase64: toBase64(small ?? bytes),
    });
  }
  return out;
}
