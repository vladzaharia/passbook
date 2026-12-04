import type { OpenAPIHono } from '@hono/zod-openapi';
import { getCookie } from 'hono/cookie';
import { z } from 'zod';
import {
  IdParamSchema,
  OAuthCallbackQuerySchema,
  OAuthRevokeSchema,
  OAuthStartSchema,
} from '../../../shared/contracts/index.ts';
import { connectors } from '../../connectors/registry.ts';
import { SESSION_COOKIE } from '../../platform/auth.ts';
import type { SessionAuth } from '../../platform/auth-types.ts';
import { type AppBindings, actorOf } from '../../platform/context.ts';
import { baseUrl } from '../../platform/env.ts';
import { ForbiddenError, NotFoundError, ValidationError } from '../../platform/errors.ts';
import { register } from '../../platform/openapi.ts';
import { clientBucket, rateLimit } from '../../platform/rate-limit.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { requireStepUp, STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import { assertLive, authorizeStoredConnection } from './access.ts';
import { registerConnectionHookRoutes } from './hooks-routes.ts';
import { finishOAuth, startOAuth } from './oauth-flow.ts';
import { revokeOAuth } from './oauth-tokens.ts';
import { getConnection } from './repo.ts';
import { requireCredentialScope } from './trust-guard.ts';

const TypeParamSchema = z.object({ type: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/) });
const notFound = () => new NotFoundError('Connection not found.', 'CONNECTION_NOT_FOUND');

/** The connection and its OAuth connector, for a caller who may manage it; a stranger gets a 404. */
async function manageable(c: Parameters<typeof serviceContext>[0], id: string) {
  assertLive(c.var.auth);
  const ctx = serviceContext(c);
  const conn = await getConnection(ctx.env.DB, id);
  if (!conn) throw notFound();
  await authorizeStoredConnection(ctx, c.var.auth, conn.orgId, 'integrations:manage');
  const def = connectors.get(conn.connectorType);
  if (!def?.oauth) throw new ValidationError('This connector does not use OAuth.');
  return { ctx, conn, def };
}

/** POST /api/v1/connections/{id}/oauth/start and /revoke. */
export function registerConnectionOAuthRoutes(router: OpenAPIHono<AppBindings>): void {
  registerConnectionHookRoutes(router);
  // Connecting or disconnecting a vendor changes what the connection trusts: a recent sign-in, for a person.
  router.use(
    '/:id/oauth/start',
    rateLimit(
      'RL_API_KEY',
      (c) => `connection-oauth-start:${actorOf(c.var.auth).id ?? clientBucket(c)}`,
    ),
  );
  router.post('/:id/oauth/start', requireStepUp(STEP_UP_SECONDS));
  router.post('/:id/oauth/revoke', requireStepUp(STEP_UP_SECONDS));
  router.post(
    '/:id/oauth/revoke',
    requireCredentialScope(async () => true),
  );
  register(
    router,
    'connections',
    {
      method: 'post',
      path: '/{id}/oauth/start',
      summary: "Start a connection's OAuth sign-in; the redirect URI is fixed by the server",
      params: IdParamSchema,
      response: OAuthStartSchema,
    },
    async (c) => {
      const { ctx, conn, def } = await manageable(c, c.req.valid('param').id);
      const auth = c.var.auth;
      // The flow is bound to a signed-in person's session; a key has none to bind.
      if (auth?.kind !== 'session') throw new ForbiddenError();
      const url = await startOAuth(ctx, def, conn, {
        userId: auth.userId,
        sessionId: auth.sessionId,
      });
      return c.json({ url });
    },
  );
  register(
    router,
    'connections',
    {
      method: 'post',
      path: '/{id}/oauth/revoke',
      summary: "Disconnect: revoke at the vendor and delete the connection's tokens",
      params: IdParamSchema,
      response: OAuthRevokeSchema,
    },
    async (c) => {
      const { ctx, conn, def } = await manageable(c, c.req.valid('param').id);
      await revokeOAuth(ctx, def, conn);
      return c.json({ revoked: true as const });
    },
  );
}

/** GET /hooks/oauth/{type}/callback: the vendor sends the browser back with the signed-in session's cookie. */
export function registerOAuthCallbackRoute(router: OpenAPIHono<AppBindings>): void {
  register(
    router,
    'connections',
    {
      method: 'get',
      path: '/oauth/{type}/callback',
      summary: 'OAuth redirect target (session and single-use state checked)',
      params: TypeParamSchema,
      query: OAuthCallbackQuerySchema,
      status: 302,
    },
    async (c) => {
      const refuse = () => new NotFoundError('Not found.', 'NOT_FOUND');
      const cookie = getCookie(c, SESSION_COOKIE);
      const session: SessionAuth | null = cookie
        ? await c.var.stores.sessions.resolve(cookie)
        : null;
      const def = connectors.get(c.req.valid('param').type);
      if (!session || !def?.oauth) throw refuse();
      const done = await finishOAuth(serviceContext(c), def, session, c.req.valid('query'));
      const back = `${baseUrl(c.env)}/admin/connections/${encodeURIComponent(done.connectionId)}`;
      return c.redirect(`${back}?oauth=${done.outcome}`, 302);
    },
  );
}
