import {
  SCREEN_ART_LIMITS,
  type ScreenArt,
  type ScreenArtFocus,
  type ScreenArtKind,
  type ScreenArtPosterUploadQuery,
} from '../../../shared/contracts/screen-art.ts';
import { MARK_MESSAGES, POSTER_MESSAGES } from '../../../shared/copy/screen-art.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { authorityDenied, ConflictError, UnavailableError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { processMark } from './mark.ts';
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
  /** The writer's proof, handed to the store's grant. */
  authority?: TenantPassWrite;
}

/** `images` is undefined when the Images binding is absent: uploads are unavailable, never faked. */
export interface PosterDeps {
  store: ScreenArtStore;
  images: ScreenArtImages | undefined;
  hooks: ScreenArtUploadHooks;
}

const POSTER_CAP = SCREEN_ART_LIMITS.poster.perOrg;
const MARK_CAP = SCREEN_ART_LIMITS.mark.perOrg;

/** Refuses before any work once the org holds its art of this kind. */
async function assertQuota(store: ScreenArtStore, orgId: string, kind: ScreenArtKind) {
  const poster = kind === 'poster';
  if ((await store.countActive(orgId, kind)) >= (poster ? POSTER_CAP : MARK_CAP))
    throw new ConflictError(
      (poster ? POSTER_MESSAGES : MARK_MESSAGES).SCREEN_ART_QUOTA,
      'SCREEN_ART_QUOTA',
    );
}
export const assertPosterQuota = (store: ScreenArtStore, orgId: string) =>
  assertQuota(store, orgId, 'poster');
export const assertMarkQuota = (store: ScreenArtStore, orgId: string) =>
  assertQuota(store, orgId, 'mark');

/** No binding: uploads are unavailable (503), before any store call. */
export function assertImages(
  images: ScreenArtImages | undefined,
): asserts images is ScreenArtImages {
  if (!images)
    throw new UnavailableError(POSTER_MESSAGES.SCREEN_ART_UNAVAILABLE, 'SCREEN_ART_UNAVAILABLE');
}

const blocked = () => new ConflictError(POSTER_MESSAGES.SCREEN_ART_BLOCKED, 'SCREEN_ART_BLOCKED');

export interface MarkUpload {
  orgId: string;
  actor: ScreenArtActor;
  name: string;
  bytes: Uint8Array;
  authority?: TenantPassWrite;
}

interface Stored {
  kind: ScreenArtKind;
  contentType: 'image/png' | 'image/webp';
  name: string;
  focus: ScreenArtFocus;
}

/**
 * Quota, pipeline, reconcile marker, R2 put, capped insert (row and audit in one write). The same
 * bytes again return the stored row (`created: false`). A definite database failure removes the
 * object; an unknown one is left to the reconcile, since the insert may have committed.
 */
async function storeArt(
  ctx: ServiceContext,
  deps: PosterDeps,
  upload: { orgId: string; actor: ScreenArtActor; bytes: Uint8Array; authority?: TenantPassWrite },
  what: Stored,
  process: (
    images: ScreenArtImages,
  ) => Promise<{ bytes: Uint8Array; width: number; height: number }>,
): Promise<{ art: ScreenArt; created: boolean }> {
  const { store, images, hooks } = deps;
  const { orgId } = upload;
  const { kind } = what;
  assertImages(images);
  await assertQuota(store, orgId, kind);

  const processed = await process(images);
  const sha = await sha256Hex(processed.bytes);
  const inputSha = await sha256Hex(upload.bytes);
  const shas = [sha, inputSha];
  const existing = await store.findBySha(orgId, kind, shas);
  if (existing) {
    if (existing.status !== 'active') throw blocked();
    return { art: existing, created: false };
  }
  if (await store.isBlocked(orgId, shas)) throw blocked();

  const id = ctx.ids.id();
  const r2Key = store.artKey(orgId, id, kind);
  await store.markReconcile(orgId);
  await store.putObject(r2Key, processed.bytes, what.contentType);
  const record: ScreenArtUploadRecord = {
    orgId,
    actor: upload.actor,
    kind,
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
        kind,
        contentType: what.contentType,
        width: processed.width,
        height: processed.height,
        bytes: processed.bytes.length,
        name: what.name,
        focus: what.focus,
        createdBy: upload.actor,
        createdAt: ctx.clock.now(),
      },
      kind === 'poster' ? POSTER_CAP : MARK_CAP,
      record,
      upload.authority,
    );
  } catch (error) {
    if (classifyD1Error(error)) await removeObject(store, ctx, r2Key);
    throw error;
  }
  if (result.status === 'exists') {
    await removeObject(store, ctx, r2Key);
    const stored = await store.findBySha(orgId, kind, shas);
    if (stored?.status !== 'active') throw blocked();
    return { art: stored, created: false };
  }
  if (result.status === 'lost') {
    await removeObject(store, ctx, r2Key);
    // A full org is a quota refusal; otherwise the grant changed under the upload.
    await assertQuota(store, orgId, kind);
    throw authorityDenied('actor');
  }
  // The row and its audit are stored together; only the mail follows.
  if (upload.actor.type === 'api_key') await noticeKeyUpload(hooks, ctx, record);
  return { art: result.art, created: true };
}

export function uploadPoster(
  ctx: ServiceContext,
  deps: PosterDeps,
  upload: PosterUpload,
): Promise<{ art: ScreenArt; created: boolean }> {
  return storeArt(
    ctx,
    deps,
    upload,
    {
      kind: 'poster',
      contentType: 'image/webp',
      name: upload.query.name,
      focus: { x: upload.query.fx, y: upload.query.fy },
    },
    (images) => processPoster(upload.bytes, images, ctx.log),
  );
}

export function uploadMark(
  ctx: ServiceContext,
  deps: PosterDeps,
  upload: MarkUpload,
): Promise<{ art: ScreenArt; created: boolean }> {
  return storeArt(
    ctx,
    deps,
    upload,
    { kind: 'mark', contentType: 'image/png', name: upload.name, focus: { x: 50, y: 50 } },
    (images) => processMark(upload.bytes, images, ctx.log),
  );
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
