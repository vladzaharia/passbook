import type { OpenAPIHono } from '@hono/zod-openapi';
import { z } from 'zod';
import { IdParamSchema } from '../../../shared/contracts/common.ts';
import type { AppBindings } from '../../platform/context.ts';
import { actorOf } from '../../platform/context.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import {
  assertStrictSignIn,
  requireStepUp,
  STEP_UP_SECONDS,
} from '../../platform/sign-in-guard.ts';
import { assertLive, authorizeStoredConnection } from '../connections/access.ts';
import { requireConnection } from '../connections/service-shared.ts';
import { removeOwnedHook } from './service-admin.ts';

const HookParamsSchema = IdParamSchema.extend({ hookId: z.string().min(1).max(64) });

/**
 * `DELETE /{id}/zapier-hooks/{hookId}` of the connections router (`connections:write` comes from its guard): an
 * admin removes one hook of a Zapier connection. A session needs `integrations:manage` and a recent sign-in.
 */
export function registerZapierHookAdminRoute(router: OpenAPIHono<AppBindings>): void {
  router.delete('/:id/zapier-hooks/:hookId', requireStepUp(STEP_UP_SECONDS));
  register(
    router,
    'connections',
    {
      method: 'delete',
      path: '/{id}/zapier-hooks/{hookId}',
      summary: 'Remove one hook of a Zapier connection; its Zap stops getting events',
      params: HookParamsSchema,
      status: 204,
    },
    async (c) => {
      const ctx = serviceContext(c);
      const auth = c.var.auth;
      assertLive(auth);
      if (auth?.kind === 'session') assertStrictSignIn(c, auth);
      const { id, hookId } = c.req.valid('param');
      const connection = await requireConnection(ctx, id);
      const authority = await authorizeStoredConnection(
        ctx,
        auth,
        connection.orgId,
        'integrations:manage',
      );
      await removeOwnedHook(ctx, actorOf(auth), authority, connection, hookId);
      return new Response(null, { status: 204 });
    },
  );
}
