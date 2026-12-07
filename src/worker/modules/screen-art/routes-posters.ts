import type { Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import {
  SCREEN_ART_LIMITS,
  ScreenArtPosterUploadQuerySchema,
  ScreenArtSchema,
} from '../../../shared/contracts/screen-art.ts';
import type { RouteAuth } from '../../platform/auth.ts';
import type { AppBindings } from '../../platform/context.ts';
import { requireEntitled } from '../../platform/entitlements.ts';
import { PayloadTooLargeError } from '../../platform/errors.ts';
import type { createRouter } from '../../platform/openapi.ts';
import { register } from '../../platform/openapi.ts';
import { enforceRateLimit } from '../../platform/rate-limit.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { POSTER_MESSAGES } from './messages.ts';
import type { ScreenArtActor, ScreenArtImages, ScreenArtStore } from './ports.ts';
import { uploadPoster } from './service.ts';

/** What the store's router (SA1) supplies: the principal checks, the store and the Images binding. */
export interface PosterRouteDeps {
  /** The write guard of the art store (live key or session with `scanning:manage`, live mode). */
  auth: RouteAuth;
  /** Org and actor of the authorised caller; never read from the body. */
  principal(c: Context<AppBindings>): { orgId: string; actor: ScreenArtActor };
  store(c: Context<AppBindings>): ScreenArtStore;
  images(c: Context<AppBindings>): ScreenArtImages | undefined;
}

/**
 * `POST /posters`. Gate: `scanning.display` (unwaived only in Test mode via `testWaived`), checked
 * before the rate limit, the quota read and the body. Not mounted by this package.
 */
export function registerPosterUpload(
  router: ReturnType<typeof createRouter>,
  deps: PosterRouteDeps,
): void {
  router.use(
    '/posters',
    bodyLimit({
      maxSize: SCREEN_ART_LIMITS.poster.maxUploadBytes,
      onError: () => {
        throw new PayloadTooLargeError(POSTER_MESSAGES.IMAGE_BYTES, 'IMAGE_BYTES');
      },
    }),
  );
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
        'IMAGE_FORMAT',
        'IMAGE_INVALID',
        'IMAGE_ANIMATED',
        'IMAGE_SIZE',
        'IMAGE_ASPECT',
        'IMAGE_BYTES',
      ],
    },
    async (c) => {
      const ctx = serviceContext(c);
      const { orgId, actor } = deps.principal(c);
      await requireEntitled(ctx, orgId, 'scanning.display');
      await enforceRateLimit(c.env, 'RL_TEMPLATE_UPLOAD', `screen-art:${orgId}`);
      const bytes = new Uint8Array(await c.req.arrayBuffer());
      const { art, created } = await uploadPoster(
        ctx,
        { store: deps.store(c), images: deps.images(c) },
        { orgId, actor, query: c.req.valid('query'), bytes },
      );
      return c.json(art, created ? 201 : 200);
    },
  );
}
