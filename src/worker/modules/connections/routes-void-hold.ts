import type { OpenAPIHono } from '@hono/zod-openapi';
import { IdParamSchema, OkSchema } from '../../../shared/contracts/common.ts';
import { VoidHoldActionSchema } from '../../../shared/contracts/connections-void-hold.ts';
import { modeOf } from '../../platform/auth.ts';
import type { AppBindings } from '../../platform/context.ts';
import { actorOf } from '../../platform/context.ts';
import { ForbiddenError, NotFoundError } from '../../platform/errors.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { peekBody, requireStepUp, STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import { authorizeStoredConnection } from './access.ts';
import { requireConnection } from './service-shared.ts';
import { resolveHeldVoids } from './void-hold.ts';

/** `/{id}/void-hold` of the connections router: confirm or discard a sync held for voiding too many passes. */
export function registerConnectionVoidHoldRoute(router: OpenAPIHono<AppBindings>): void {
  router.post(
    '/:id/void-hold',
    requireStepUp(STEP_UP_SECONDS, async (c) => (await peekBody(c)).action === 'confirm'),
  );
  register(
    router,
    'connections',
    {
      method: 'post',
      path: '/{id}/void-hold',
      summary: 'Confirm or discard a sync held for voiding too many passes',
      params: IdParamSchema,
      body: VoidHoldActionSchema,
      response: OkSchema,
    },
    async (c) => {
      if (modeOf(c.var.auth) !== 'live')
        throw new NotFoundError('Connection not found.', 'CONNECTION_NOT_FOUND');
      const ctx = serviceContext(c);
      const id = c.req.valid('param').id;
      const conn = await requireConnection(ctx, id);
      await authorizeStoredConnection(ctx, c.var.auth, conn.orgId, 'integrations:manage');
      const action = c.req.valid('json').action;
      if (action === 'confirm' && c.var.auth?.kind === 'api_key')
        throw new ForbiddenError('A person must confirm a void hold.');
      await resolveHeldVoids(ctx, actorOf(c.var.auth), id, action);
      return c.json({ ok: true });
    },
  );
}
