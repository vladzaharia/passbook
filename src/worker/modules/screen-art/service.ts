import {
  SCREEN_ART_LIMITS,
  type ScreenArt,
  type ScreenArtPosterUploadQuery,
} from '../../../shared/contracts/screen-art.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { authorityDenied, ConflictError, UnavailableError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { POSTER_MESSAGES } from './messages.ts';
import type {
  ScreenArtActor,
  ScreenArtImages,
  ScreenArtStore,
  ScreenArtUploadHooks,
  ScreenArtUploadRecord,
} from './ports.ts';
import { processPoster } from './poster.ts';

export interface PosterUpload {
  orgId: string;
  actor: ScreenArtActor;
  query: ScreenArtPosterUploadQuery;
  bytes: Uint8Array;
}

/** `images` is undefined when the Images binding is absent: uploads are unavailable, never faked. */
export interface PosterDeps {
  store: ScreenArtStore;
  images: ScreenArtImages | undefined;
  hooks: ScreenArtUploadHooks;
}

const POSTER_CAP = SCREEN_ART_LIMITS.poster.perOrg;

/** Refuses before any work once the org holds its posters. */
export async function assertPosterQuota(store: ScreenArtStore, orgId: string): Promise<void> {
  if ((await store.countActive(orgId, 'poster')) >= POSTER_CAP)
    throw new ConflictError(POSTER_MESSAGES.SCREEN_ART_QUOTA, 'SCREEN_ART_QUOTA');
}

/** No binding: uploads are unavailable (503), before any store call. */
export function assertImages(
  images: ScreenArtImages | undefined,
): asserts images is ScreenArtImages {
  if (!images)
    throw new UnavailableError(POSTER_MESSAGES.SCREEN_ART_UNAVAILABLE, 'SCREEN_ART_UNAVAILABLE');
}

const blocked = () => new ConflictError(POSTER_MESSAGES.SCREEN_ART_BLOCKED, 'SCREEN_ART_BLOCKED');

/**
 * Pipeline, reconcile marker, R2 put, capped insert (row and audit in one write). The same bytes again return the stored row
 * (`created: false`). A definite database failure removes the object; an unknown one is left to the
 * reconcile, since the insert may have committed.
 */
export async function uploadPoster(
  ctx: ServiceContext,
  deps: PosterDeps,
  upload: PosterUpload,
): Promise<{ art: ScreenArt; created: boolean }> {
  const { store, images, hooks } = deps;
  const { orgId } = upload;
  assertImages(images);
  await assertPosterQuota(store, orgId);

  const processed = await processPoster(upload.bytes, images, ctx.log);
  const sha = await sha256Hex(processed.bytes);
  const inputSha = await sha256Hex(upload.bytes);
  const shas = [sha, inputSha];
  const existing = await store.findBySha(orgId, 'poster', shas);
  if (existing) {
    if (existing.status !== 'active') throw blocked();
    return { art: existing, created: false };
  }
  if (await store.isBlocked(orgId, shas)) throw blocked();

  const id = ctx.ids.id();
  const r2Key = store.artKey(orgId, id);
  await store.markReconcile(orgId);
  await store.putObject(r2Key, processed.bytes, 'image/webp');
  const record: ScreenArtUploadRecord = {
    orgId,
    actor: upload.actor,
    kind: 'poster',
    sha,
    inputSha,
    width: processed.width,
    height: processed.height,
    bytes: processed.bytes.length,
  };
  let result: Awaited<ReturnType<ScreenArtStore['insertCapped']>>;
  try {
    result = await store.insertCapped(
      {
        id,
        orgId,
        sha,
        inputSha,
        r2Key,
        kind: 'poster',
        contentType: 'image/webp',
        width: processed.width,
        height: processed.height,
        bytes: processed.bytes.length,
        name: upload.query.name,
        focus: { x: upload.query.fx, y: upload.query.fy },
        createdBy: upload.actor,
        createdAt: ctx.clock.now(),
      },
      POSTER_CAP,
      record,
    );
  } catch (error) {
    if (classifyD1Error(error)) await removeObject(store, ctx, r2Key);
    throw error;
  }
  if (result.status === 'exists') {
    await removeObject(store, ctx, r2Key);
    const stored = await store.findBySha(orgId, 'poster', shas);
    if (stored?.status !== 'active') throw blocked();
    return { art: stored, created: false };
  }
  if (result.status === 'lost') {
    await removeObject(store, ctx, r2Key);
    // A full org is a quota refusal; otherwise the grant changed under the upload.
    await assertPosterQuota(store, orgId);
    throw authorityDenied('actor');
  }
  // The row and its audit are stored together; only the mail follows.
  if (upload.actor.type === 'api_key') await noticeKeyUpload(hooks, ctx, record);
  return { art: result.art, created: true };
}

/** Best effort: a failed delete is left to the reconcile and never replaces the original outcome. */
async function removeObject(
  store: ScreenArtStore,
  ctx: ServiceContext,
  key: string,
): Promise<void> {
  try {
    await store.deleteObject(key);
  } catch {
    ctx.log.error('screen_art.object_delete_failed', { code: 'SCREEN_ART_OBJECT_DELETE_FAILED' });
  }
}

/** The mail is a courtesy: its failure is logged by code and never undoes a stored upload. */
async function noticeKeyUpload(
  hooks: ScreenArtUploadHooks,
  ctx: ServiceContext,
  record: ScreenArtUploadRecord,
): Promise<void> {
  try {
    await hooks.noticeKeyUpload(record);
  } catch {
    ctx.log.error('screen_art.key_notice_failed', { code: 'SCREEN_ART_KEY_NOTICE_FAILED' });
  }
}
