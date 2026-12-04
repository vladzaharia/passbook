import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import { z } from 'zod';
import { WebhookAckSchema } from '../../../shared/contracts/index.ts';
import { defaultBodyLimit } from '../../platform/body-limit.ts';
import type { AppBindings } from '../../platform/context.ts';
import { createRouter, guard, register } from '../../platform/openapi.ts';
import { clientIp, rateLimit } from '../../platform/rate-limit.ts';
import { ownRoutesOnly } from '../../platform/router-scope.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { receiveBillingWebhook, requireWebhookProvider } from './inbound.ts';

const ProviderParamSchema = z.object({ provider: z.string().min(1).max(64) });

/** The provider segment of the path, without a trailing slash; only a known provider reaches the rate limit. */
const providerOf = (c: Context<AppBindings>): string =>
  new URL(c.req.url).pathname.replace(/\/+$/, '').split('/').pop() ?? '';

/** Unknown and manual providers answer 404 before the body cap and the rate limit see the request. */
const knownProvider = createMiddleware<AppBindings>(async (c, next) => {
  requireWebhookProvider(providerOf(c));
  await next();
});

/** Signed provider webhooks have no session and no API key. */
export function registerBillingHookRoutes(router: OpenAPIHono<AppBindings>): void {
  router.use('*', ownRoutesOnly(router, knownProvider));
  router.use('*', ownRoutesOnly(router, defaultBodyLimit()));
  guard(
    router,
    rateLimit('RL_WEBHOOK', (c) => `billing:${providerOf(c)}:${clientIp(c)}`),
  );
  register(
    router,
    'hooks',
    {
      method: 'post',
      path: '/{provider}',
      summary: 'Inbound billing provider webhook (signature verified)',
      params: ProviderParamSchema,
      status: 200,
      response: WebhookAckSchema,
    },
    async (c) => {
      const { provider } = c.req.valid('param');
      const body = new Uint8Array(await c.req.raw.arrayBuffer());
      await receiveBillingWebhook(serviceContext(c), provider, c.req.raw.headers, body);
      return c.json({ accepted: true as const }, 200);
    },
  );
}

/** /hooks/billing: provider webhooks. */
export const billingHookRoutes = createRouter({ bodyLimit: false });
registerBillingHookRoutes(billingHookRoutes);
