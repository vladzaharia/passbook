import type { ServiceContext } from '../../platform/service-context.ts';
import { passArtKeys } from '../passes/pass-art.ts';
import { sweepOneTransferAssetGc } from '../passes/transfer-asset-gc.ts';

/** The composed artwork of the passes whose photos go: it carries the photo, so it goes too. */
export async function photoArtKeys(
  ctx: ServiceContext,
  photos: readonly { passId: string; key: string }[],
): Promise<string[]> {
  const out: string[] = [];
  for (const { passId, key } of photos) {
    const org = /^member-photos\/([^/]+)\//.exec(key)?.[1];
    if (org) out.push(...(await passArtKeys(ctx.env.BUCKET, org, passId)));
  }
  return out;
}

/** Deletes the artwork, trying twice. False when it is still there: the caller keeps the photo rows. */
export async function deletePhotoArt(
  ctx: ServiceContext,
  keys: readonly string[],
): Promise<boolean> {
  if (keys.length === 0) return true;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await ctx.env.BUCKET.delete([...keys]);
      return true;
    } catch (error) {
      ctx.log.error('retention.photo_art_failed', { code: 'RETENTION_PHOTO_ART', attempt, error });
    }
  }
  return false;
}

/**
 * After the rows, receipt and queued deletes committed together: try each object now. A failure is logged;
 * the queue entry stays, so the daily transfer-asset job removes the object. The artwork goes again too:
 * a build that read the photo before the commit may have stored it since.
 */
export async function settlePhotoObjects(
  ctx: ServiceContext,
  keys: readonly { passId: string; key: string }[],
): Promise<void> {
  try {
    await deletePhotoArt(ctx, await photoArtKeys(ctx, keys));
  } catch (error) {
    ctx.log.error('retention.photo_art_failed', { code: 'RETENTION_PHOTO_ART', error });
  }
  for (const { key } of keys) {
    try {
      await sweepOneTransferAssetGc(ctx, key);
    } catch (error) {
      ctx.log.error('retention.photo_object_failed', { code: 'RETENTION_PHOTO_OBJECT', error });
    }
  }
}
