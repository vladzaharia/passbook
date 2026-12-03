import type { OpenAPIHono } from '@hono/zod-openapi';
import { MintedApiKeySchema, ZapierKeySchema } from '../../../shared/contracts/api-keys.ts';
import { IdParamSchema } from '../../../shared/contracts/common.ts';
import type { AppBindings } from '../../platform/context.ts';
import { ForbiddenError, NotFoundError } from '../../platform/errors.ts';
import { register } from '../../platform/openapi.ts';
import { enforceRateLimit } from '../../platform/rate-limit.ts';
import { serviceContext } from '../../platform/service-context.ts';
import {
  assertStrictSignIn,
  requireStepUp,
  STEP_UP_SECONDS,
} from '../../platform/sign-in-guard.ts';
import { assertLive, authorizeStoredConnection } from '../connections/access.ts';
import { requireConnection } from '../connections/service-shared.ts';
import { idempotentSecret } from './idempotent-secret.ts';
import { boundConnectionKey } from './repo-connection-key.ts';
import { assertZapier, mintConnectionKey } from './service-connection-key.ts';
import { toDto } from './service-dto.ts';

/**
 * `POST /{id}/zapier-key` of the connections router (`connections:write` comes from its guard): the key a Zapier
 * connection's hooks are made with. A session needs `integrations:manage` and a recent sign-in; a key needs
 * `api-keys:write` as well. Calling it again is a reconnect. `GET` reads under the key list's authority: a session
 * needs `integrations:read`, a key `api-keys:write` (and `connections:read`), and neither needs a recent sign-in.
 */
export function registerConnectionKeyRoute(router: OpenAPIHono<AppBindings>): void {
  router.post('/:id/zapier-key', requireStepUp(STEP_UP_SECONDS));
  register(
    router,
    'connections',
    {
      method: 'post',
      path: '/{id}/zapier-key',
      summary: "Make a Zapier connection's key (secret shown once); a new key replaces the old one",
      params: IdParamSchema,
      status: 201,
      response: MintedApiKeySchema,
    },
    async (c) => {
      const ctx = serviceContext(c);
      const auth = c.var.auth;
      if (auth?.kind === 'session') assertStrictSignIn(c, auth);
      if (auth?.kind === 'api_key' && !auth.scopes.includes('api-keys:write'))
        throw new ForbiddenError('The API key lacks the api-keys:write scope.', 'MISSING_SCOPE');
      const connection = await requireConnection(ctx, c.req.valid('param').id);
      const authority = await authorizeStoredConnection(
        ctx,
        auth,
        connection.orgId,
        'integrations:manage',
      );
      await enforceRateLimit(c.env, 'RL_REFRESH', `RL_REFRESH:zapier-key:${connection.id}`);
      c.header('cache-control', 'no-store');
      return idempotentSecret(
        c,
        ctx,
        connection.orgId,
        { id: connection.id },
        201,
        () => mintConnectionKey(ctx, authority, connection),
        ({ secret: _secret, ...stored }) => stored,
      );
    },
  );

  register(
    router,
    'connections',
    {
      method: 'get',
      path: '/{id}/zapier-key',
      summary: "A Zapier connection's key in the caller's mode, never its secret",
      params: IdParamSchema,
      response: ZapierKeySchema,
    },
    async (c) => {
      const ctx = serviceContext(c);
      const auth = c.var.auth;
      // D8a: the read is Live only, like connection detail; a Test key is API-only (minted by POST, listed under /api-keys).
      assertLive(auth);
      if (auth?.kind === 'api_key' && !auth.scopes.includes('api-keys:write'))
        throw new ForbiddenError('The API key lacks the api-keys:write scope.', 'MISSING_SCOPE');
      const connection = await requireConnection(ctx, c.req.valid('param').id);
      const authority = await authorizeStoredConnection(
        ctx,
        auth,
        connection.orgId,
        'integrations:read',
      );
      assertZapier(connection);
      const row = await boundConnectionKey(
        ctx.env.DB,
        connection.orgId,
        connection.id,
        authority.mode,
        ctx.clock.now(),
      );
      if (!row) throw new NotFoundError('This connection has no key.', 'CONNECTION_KEY_NOT_FOUND');
      c.header('cache-control', 'no-store');
      const { id, prefix, secretPrefix, mode, createdAt, lastUsedAt } = toDto(row);
      return c.json({ id, prefix, secretPrefix, mode, createdAt, lastUsedAt });
    },
  );
}
