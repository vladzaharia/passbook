import type { Context } from 'hono';
import {
  SCREEN_ART_LIMITS,
  ScreenArtPosterUploadQuerySchema,
  ScreenArtSchema,
} from '../../../shared/contracts/screen-art.ts';
import { POSTER_MESSAGES } from '../../../shared/copy/screen-art.ts';
import {
  type AuthContext,
  assertOrgAccess,
  modeOf,
  type RouteAuth,
  verifiedScopeOf,
} from '../../platform/auth.ts';
import type { AppBindings } from '../../platform/context.ts';
import { requireEntitled } from '../../platform/entitlements.ts';
import {
  AppError,
  ForbiddenError,
  PayloadTooLargeError,
  ValidationError,
} from '../../platform/errors.ts';
import type { createRouter } from '../../platform/openapi.ts';
import { register } from '../../platform/openapi.ts';
import { enforceRateLimit } from '../../platform/rate-limit.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { type TenantPassWrite, tenantAuthorityOf } from '../passes/http.ts';
import type {
  ScreenArtActor,
  ScreenArtImages,
  ScreenArtStore,
  ScreenArtUploadHooks,
} from './ports.ts';
import { assertImages, assertPosterQuota, uploadPoster } from './service.ts';
import { sniffMime } from './sniff.ts';

/** What the store's router (SA1) supplies: the principal checks, the store and the Images binding. */
export interface PosterRouteDeps {
  /**
   * The write guard of the art store (the `screen-art:write` scope; Live mode is checked in the handler). It must
   * carry `feature: { key: 'scanning.display', testWaived: true }`: this factory does not set it.
   */
  auth: RouteAuth;
  /** Org and actor of the authorised caller; never read from the body. */
  principal(c: Context<AppBindings>): { orgId: string; actor: ScreenArtActor };
  store(c: Context<AppBindings>): ScreenArtStore;
  images(c: Context<AppBindings>): ScreenArtImages | undefined;
  hooks(c: Context<AppBindings>): ScreenArtUploadHooks;
}

/** The mount cannot weaken the guard: the exact `screen-art:write` scope (it exercises no capability, so none is declared), gated by `scanning.display`. */
export function assertWriteGuard(auth: RouteAuth): void {
  const feature = 'platform' in auth ? undefined : auth.feature;
  const gated = typeof feature === 'object' && feature.key === 'scanning.display';
  if (
    !('scope' in auth) ||
    auth.scope !== 'screen-art:write' ||
    !gated ||
    feature.testWaived !== true
  )
    throw new Error(
      'screen-art upload needs a screen-art:write scope route gated by scanning.display',
    );
}

const UPLOAD_CAP = SCREEN_ART_LIMITS.poster.maxUploadBytes;
const POSTER_TYPES: readonly string[] = SCREEN_ART_LIMITS.poster.mimeTypes;
const tooLarge = () => new PayloadTooLargeError(POSTER_MESSAGES.IMAGE_BYTES, 'IMAGE_BYTES');
const badFormat = () => new ValidationError(POSTER_MESSAGES.IMAGE_FORMAT, [], 'IMAGE_FORMAT');

/**
 * The guard declares no capability (`screen-art:write` exercises none, so `register` refuses one), so the
 * handler proves who may write: a key the guard verified for the scope, in its own org, or a session
 * holding `scanning:manage` there. Anyone else is refused.
 */
export async function proveWriter(
  ctx: ServiceContext,
  auth: AuthContext | undefined,
  orgId: string,
): Promise<TenantPassWrite> {
  if (auth?.kind === 'session') return tenantAuthorityOf(ctx, auth, orgId, 'scanning:manage');
  if (auth?.kind === 'api_key' && verifiedScopeOf(auth) === 'screen-art:write') {
    // Org art: only a key of this org writes it (assertOrgAccess admits a key with no org).
    if (auth.orgId === null || auth.orgId !== orgId) throw new ForbiddenError();
    assertOrgAccess(auth, orgId);
    return tenantAuthorityOf(ctx, auth, orgId, 'scanning:manage', { artKey: true });
  }
  throw new ForbiddenError();
}

/** The exact type, no parameters, one of the poster types. */
function declaredType(c: Context<AppBindings>): string {
  const type = c.req.header('content-type');
  if (!type || !POSTER_TYPES.includes(type)) throw badFormat();
  return type;
}

/** A length is required and capped up front; the stream is then counted and cut off at the cap. */
export async function readBody(
  c: Context<AppBindings>,
  cap: number = UPLOAD_CAP,
): Promise<Uint8Array> {
  const header = c.req.header('content-length');
  if (!header || !/^\d+$/.test(header))
    throw new AppError('LENGTH_REQUIRED', 411, POSTER_MESSAGES.LENGTH_REQUIRED);
  if (Number(header) > cap) throw tooLarge();
  const stream = c.req.raw.body;
  if (!stream) return new Uint8Array();
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > cap) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return bytes;
}

/**
 * `POST /posters`. Gate: `scanning.display` (unwaived only in Test mode via `testWaived`), checked
 * first, then the rate limit, the binding and quota checks, and only then the body. Not mounted by this package.
 * The router it registers on must be `createRouter({ bodyLimit: false })`: the default cap would refuse
 * the upload before this handler, and the body is read here after the checks (other paths on that
 * router add `defaultBodyLimit(/\/posters$/)`'s cap themselves).
 */
export function registerPosterUpload(
  router: ReturnType<typeof createRouter>,
  deps: PosterRouteDeps,
): void {
  assertWriteGuard(deps.auth);
  register(
    router,
    'screen-art',
    {
      method: 'post',
      path: '/posters',
      summary: 'Upload a poster image (JPEG, PNG or WebP body)',
      query: ScreenArtPosterUploadQuerySchema,
      response: ScreenArtSchema,
      status: 201,
      auth: deps.auth,
      codes: [
        'SCREEN_ART_QUOTA',
        'SCREEN_ART_UNAVAILABLE',
        'SCREEN_ART_BLOCKED',
        'SCREEN_ART_LIVE_ONLY',
        'IMAGE_FORMAT',
        'IMAGE_INVALID',
        'IMAGE_ANIMATED',
        'IMAGE_SIZE',
        'IMAGE_ASPECT',
        'IMAGE_BYTES',
        'LENGTH_REQUIRED',
      ],
    },
    async (c) => {
      const ctx = serviceContext(c);
      const { orgId, actor } = deps.principal(c);
      const auth = c.get('auth');
      if (modeOf(auth) !== 'live')
        throw new ForbiddenError(POSTER_MESSAGES.SCREEN_ART_LIVE_ONLY, 'SCREEN_ART_LIVE_ONLY');
      const authority = await proveWriter(ctx, auth, orgId);
      await requireEntitled(ctx, orgId, 'scanning.display');
      await enforceRateLimit(c.env, 'RL_SCREEN_ART_UPLOAD', `screen-art:${orgId}`);
      const store = deps.store(c);
      const images = deps.images(c);
      assertImages(images);
      await assertPosterQuota(store, orgId);
      const type = declaredType(c);
      const bytes = await readBody(c);
      if (sniffMime(bytes) !== type) throw badFormat();
      const { art, created } = await uploadPoster(
        ctx,
        { store, images, hooks: deps.hooks(c) },
        { orgId, actor, query: c.req.valid('query'), bytes, authority },
      );
      return c.json(art, created ? 201 : 200);
    },
  );
}
