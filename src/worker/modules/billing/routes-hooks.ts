import type { OpenAPIHono } from '@hono/zod-openapi';
import { z } from 'zod';
import { WebhookAckSchema } from '../../../shared/contracts/index.ts';
import type { AppBindings } from '../../platform/context.ts';
import { createRouter, guard, register } from '../../platform/openapi.ts';
import { clientIp, rateLimit } from '../../platform/rate-limit.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { receiveBillingWebhook, requireWebhookProvider } from './inbound.ts';

const ProviderParamSchema = z.object({ provider: z.string().min(1).max(64) });

/** Signed provider webhooks have no session and no API key. */
export function registerBillingHookRoutes(router: OpenAPIHono<AppBindings>): void {
  guard(
    router,
    rateLimit('RL_WEBHOOK', (c) => `billing:${c.req.path}:${clientIp(c)}`),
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
      requireWebhookProvider(provider);
      const body = new Uint8Array(await c.req.raw.arrayBuffer());
      await receiveBillingWebhook(serviceContext(c), provider, c.req.raw.headers, body);
      return c.json({ accepted: true as const }, 200);
    },
  );
}

/** /hooks/billing: provider webhooks. */
export const billingHookRoutes = createRouter();
registerBillingHookRoutes(billingHookRoutes);
