import type { OpenAPIHono } from '@hono/zod-openapi';
import {
  BackfillResponseSchema,
  BackfillSchema,
  HookActionParamSchema,
  HookStateSchema,
  IdParamSchema,
} from '../../../shared/contracts/index.ts';
import { modeOf } from '../../platform/auth.ts';
import { type AppBindings, actorOf } from '../../platform/context.ts';
import { NotFoundError } from '../../platform/errors.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { authorizeStoredConnection } from './access.ts';
import { backfill, registerHooks, unregisterHooks } from './hooks.ts';
import { getConnection } from './repo.ts';

/** The stored connection's authority, live mode only; a stranger gets a 404. */
async function manageable(c: Parameters<typeof serviceContext>[0], id: string) {
  const ctx = serviceContext(c);
  const notFound = () => new NotFoundError('Connection not found.', 'CONNECTION_NOT_FOUND');
  if (modeOf(c.var.auth) !== 'live') throw notFound();
  const conn = await getConnection(ctx.env.DB, id);
  if (!conn) throw notFound();
  const authority = await authorizeStoredConnection(
    ctx,
    c.var.auth,
    conn.orgId,
    'integrations:manage',
  );
  return { ctx, authority };
}

/** POST /api/v1/connections/{id}/backfill and /hooks/{register|unregister}. */
export function registerConnectionHookRoutes(router: OpenAPIHono<AppBindings>): void {
  register(
    router,
    'connections',
    {
      method: 'post',
      path: '/{id}/backfill',
      summary: 'Replay a window of the source through a run of its own',
      params: IdParamSchema,
      body: BackfillSchema,
      status: 202,
      response: BackfillResponseSchema,
    },
    async (c) => {
      const { ctx, authority } = await manageable(c, c.req.valid('param').id);
      const started = await backfill(
        ctx,
        actorOf(c.var.auth),
        c.req.valid('param').id,
        c.req.valid('json'),
        authority,
      );
      return c.json({ runId: started.runId, operationId: null }, 202);
    },
  );
  register(
    router,
    'connections',
    {
      method: 'post',
      path: '/{id}/hooks/{action}',
      summary: "Register or unregister the vendor's webhooks",
      params: HookActionParamSchema,
      response: HookStateSchema,
    },
    async (c) => {
      const { id, action } = c.req.valid('param');
      const { ctx } = await manageable(c, id);
      const actor = actorOf(c.var.auth);
      return c.json(
        action === 'register'
          ? await registerHooks(ctx, actor, id)
          : await unregisterHooks(ctx, actor, id),
      );
    },
  );
}
