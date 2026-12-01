import type { OpenAPIHono } from '@hono/zod-openapi';
import { IdParamSchema } from '../../../shared/contracts/common.ts';
import {
  ConflictListQuerySchema,
  ConflictListSchema,
  ConflictParamSchema,
  ConflictSchema,
  ResolveConflictSchema,
} from '../../../shared/contracts/connections-conflicts.ts';
import { modeOf } from '../../platform/auth.ts';
import type { AppBindings } from '../../platform/context.ts';
import { actorOf } from '../../platform/context.ts';
import { NotFoundError } from '../../platform/errors.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { authorizeStoredConnection } from './access.ts';
import { listConnectionConflicts, resolveConnectionConflict } from './conflicts.ts';
import { requireConnection } from './service-shared.ts';

/** `/{id}/conflicts` of the connections router. Stored connections have no Test environment. */
export function registerConnectionConflictRoutes(router: OpenAPIHono<AppBindings>): void {
  register(
    router,
    'connections',
    {
      method: 'get',
      path: '/{id}/conflicts',
      summary: 'List the conflicts of a connection',
      params: IdParamSchema,
      query: ConflictListQuerySchema,
      response: ConflictListSchema,
    },
    async (c) => {
      if (modeOf(c.var.auth) !== 'live')
        throw new NotFoundError('Connection not found.', 'CONNECTION_NOT_FOUND');
      const ctx = serviceContext(c);
      const id = c.req.valid('param').id;
      const conn = await requireConnection(ctx, id);
      await authorizeStoredConnection(ctx, c.var.auth, conn.orgId, 'integrations:read');
      return c.json(await listConnectionConflicts(ctx, id, c.req.valid('query')));
    },
  );
  register(
    router,
    'connections',
    {
      method: 'post',
      path: '/{id}/conflicts/{cid}/resolve',
      summary: 'Resolve a conflict by keeping one side',
      params: ConflictParamSchema,
      body: ResolveConflictSchema,
      response: ConflictSchema,
    },
    async (c) => {
      if (modeOf(c.var.auth) !== 'live')
        throw new NotFoundError('Connection not found.', 'CONNECTION_NOT_FOUND');
      const ctx = serviceContext(c);
      const { id, cid } = c.req.valid('param');
      const conn = await requireConnection(ctx, id);
      await authorizeStoredConnection(ctx, c.var.auth, conn.orgId, 'integrations:manage');
      return c.json(
        await resolveConnectionConflict(
          ctx,
          actorOf(c.var.auth),
          id,
          cid,
          c.req.valid('json').keep,
        ),
      );
    },
  );
}
