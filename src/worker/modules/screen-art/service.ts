import {
  SCREEN_ART_LIMITS,
  type ScreenArt,
  type ScreenArtPosterUploadQuery,
} from '../../../shared/contracts/screen-art.ts';
import { classifyD1Error } from '../../platform/db.ts';
import {
  authorityDenied,
  ConflictError,
  ForbiddenError,
  UnavailableError,
} from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { POSTER_MESSAGES } from './messages.ts';
import type { ScreenArtActor, ScreenArtImages, ScreenArtStore } from './ports.ts';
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
}

const POSTER_CAP = SCREEN_ART_LIMITS.poster.perOrg;

/** Refuses before any work once the org holds its posters. */
export async function assertPosterQuota(store: ScreenArtStore, orgId: string): Promise<void> {
  if ((await store.countActive(orgId, 'poster')) >= POSTER_CAP)
    throw new ConflictError(POSTER_MESSAGES.SCREEN_ART_QUOTA, 'SCREEN_ART_QUOTA');
}

const blocked = () => new ForbiddenError(POSTER_MESSAGES.SCREEN_ART_BLOCKED, 'SCREEN_ART_BLOCKED');

/**
 * Pipeline, reconcile marker, R2 put, capped insert. The same bytes again return the stored row
 * (`created: false`). A definite database failure removes the object; an unknown one is left to the
 * reconcile, since the insert may have committed.
 */
export async function uploadPoster(
  ctx: ServiceContext,
  deps: PosterDeps,
  upload: PosterUpload,
): Promise<{ art: ScreenArt; created: boolean }> {
  const { store, images } = deps;
  const { orgId } = upload;
  if (!images)
    throw new UnavailableError(POSTER_MESSAGES.SCREEN_ART_UNAVAILABLE, 'SCREEN_ART_UNAVAILABLE');
  await assertPosterQuota(store, orgId);

  const processed = await processPoster(upload.bytes, images, ctx.log);
  const sha = await sha256Hex(processed.bytes);
  const existing = await store.findBySha(orgId, 'poster', sha);
  if (existing) {
    if (existing.status !== 'active') throw blocked();
    return { art: existing, created: false };
  }
  if (await store.isBlocked(sha)) throw blocked();

  const id = ctx.ids.id();
  const r2Key = `orgs/${orgId}/screen-art/${id}.webp`;
  await store.markReconcile(orgId);
  await store.putObject(r2Key, processed.bytes, 'image/webp');
  try {
    const result = await store.insertCapped(
      {
        id,
        orgId,
        sha,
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
    );
    // The pre-read showed room, so no row means the grant changed, not the cap.
    if (result.status === 'lost') {
      await store.deleteObject(r2Key);
      throw authorityDenied('actor');
    }
    return { art: result.art, created: true };
  } catch (error) {
    if (classifyD1Error(error)) await store.deleteObject(r2Key);
    throw error;
  }
}
