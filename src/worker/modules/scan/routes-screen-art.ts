import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Context, Next } from 'hono';
import { z } from 'zod';
import { ScreenShaSchema } from '../../../shared/contracts/scan-screen.ts';
import type { AppBindings } from '../../platform/context.ts';
import { AppError } from '../../platform/errors.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { requireScanActor, scanActorOf } from './guard.ts';
import { openScreenArt, screenArtMissing } from './screen-art.ts';

const ParamSchema = z.object({ sha: ScreenShaSchema });
const QuerySchema = z.object({ s: z.enum(['1x', '2x', '3x']).optional() });

const deviceActor = requireScanActor({
  capability: 'scanning:read',
  staffOptional: true,
  screens: true,
  rateNamespace: 'image',
});

/**
 * Mount before the route. A device the guard refuses (revoked, unpaired, wrong org or mode, a
 * lapsed credential) gets the same 404 as a sha that is not its own. A rate limit stays a 429.
 */
export function mountScreenArtGuard(router: OpenAPIHono<AppBindings>): void {
  router.use('/screen/art/:sha', async (c: Context<AppBindings>, next: Next) => {
    let reached = false;
    try {
      await deviceActor(c, async () => {
        reached = true;
        await next();
      });
    } catch (error) {
      if (reached || !(error instanceof AppError) || error.status === 429 || error.status >= 500) throw error;
      serviceContext(c).log.warn('scan.screen_art.miss', { code: 'SCREEN_ART_REFUSED' });
      throw screenArtMissing();
    }
  });
}

/** `GET /scan/screen/art/{sha}`: the template images a paired screen or kiosk may draw. */
export function registerScanScreenArtRoute(router: OpenAPIHono<AppBindings>): void {
  register(
    router,
    'scan',
    {
      method: 'get',
      path: '/screen/art/{sha}',
      summary: 'Screen art by sha256',
      params: ParamSchema,
      query: QuerySchema,
      codes: ['IMAGE_NOT_FOUND'],
    },
    async (c) =>
      openScreenArt(
        serviceContext(c),
        scanActorOf(c),
        c.req.valid('param').sha,
        c.req.valid('query').s,
        c.req.header('if-none-match'),
      ),
  );
}
