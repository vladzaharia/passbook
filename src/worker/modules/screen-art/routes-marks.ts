import type { Context } from 'hono';
import {
  SCREEN_ART_LIMITS,
  ScreenArtMarkUploadQuerySchema,
  ScreenArtSchema,
} from '../../../shared/contracts/screen-art.ts';
import { MARK_MESSAGES } from '../../../shared/copy/screen-art.ts';
import { modeOf } from '../../platform/auth.ts';
import type { AppBindings } from '../../platform/context.ts';
import { requireEntitled } from '../../platform/entitlements.ts';
import { ForbiddenError, ValidationError } from '../../platform/errors.ts';
import type { createRouter } from '../../platform/openapi.ts';
import { register } from '../../platform/openapi.ts';
import { enforceRateLimit } from '../../platform/rate-limit.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { assertWriteGuard, type PosterRouteDeps, proveWriter, readBody } from './routes-posters.ts';
import { assertImages, assertMarkQuota, uploadMark } from './service.ts';
import { sniffMime } from './sniff.ts';

const badFormat = () => new ValidationError(MARK_MESSAGES.IMAGE_FORMAT, [], 'IMAGE_FORMAT');

function declaredPng(c: Context<AppBindings>): void {
  if (c.req.header('content-type') !== 'image/png') throw badFormat();
}

/** `POST /marks`: same order as posters (guard, mode, writer, entitlement, rate limit, binding, quota, body). */
export function registerMarkUpload(
  router: ReturnType<typeof createRouter>,
  deps: PosterRouteDeps,
): void {
  assertWriteGuard(deps.auth);
  register(
    router,
    'screen-art',
    {
      method: 'post',
      path: '/marks',
      summary: 'Upload a mark image (PNG body)',
      query: ScreenArtMarkUploadQuerySchema,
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
        'IMAGE_NO_ALPHA',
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
        throw new ForbiddenError(MARK_MESSAGES.SCREEN_ART_LIVE_ONLY, 'SCREEN_ART_LIVE_ONLY');
      const authority = await proveWriter(ctx, auth, orgId);
      await requireEntitled(ctx, orgId, 'scanning.display');
      await enforceRateLimit(c.env, 'RL_SCREEN_ART_UPLOAD', `screen-art:${orgId}`);
      const store = deps.store(c);
      const images = deps.images(c);
      assertImages(images);
      await assertMarkQuota(store, orgId);
      declaredPng(c);
      const bytes = await readBody(c, SCREEN_ART_LIMITS.mark.maxUploadBytes);
      if (sniffMime(bytes) !== 'image/png') throw badFormat();
      const { art, created } = await uploadMark(
        ctx,
        { store, images, hooks: deps.hooks(c) },
        { orgId, actor, name: c.req.valid('query').name, bytes, authority },
      );
      return c.json(art, created ? 201 : 200);
    },
  );
}
