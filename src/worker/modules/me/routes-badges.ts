import type { Context } from 'hono';
import { z } from 'zod';
import {
  BadgeNotMeRequestSchema,
  BadgeNotMeResponseSchema,
  MyBadgesSchema,
  SetBadgePinResponseSchema,
  SetBadgePinSchema,
} from '../../../shared/contracts/scan-badges.ts';
import { currentUserId } from '../../platform/auth.ts';
import type { AppBindings } from '../../platform/context.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { reportBadgePinNotMe } from './service-badge-not-me.ts';
import { setMyBadgePin } from './service-badge-pin.ts';
import { listMyBadges } from './service-badges.ts';

type C = Context<AppBindings>;
type Router = ReturnType<typeof createRouter>;

/** Holder routes only: the guard on `meRoutes` takes a signed-in holder session, never a key. */
export function registerMyBadges(router: Router): void {
  register(
    router,
    'me',
    { method: 'get', path: '/badges', summary: 'My staff badges', response: MyBadgesSchema },
    async (c: C) => {
      c.header('cache-control', 'private, no-store');
      return c.json(await listMyBadges(serviceContext(c), currentUserId(c)));
    },
  );
  register(
    router,
    'me',
    {
      method: 'put',
      path: '/badges/{staffId}/pin',
      summary: 'Set or change my badge PIN',
      params: z.object({ staffId: z.string().min(1).max(64) }),
      body: SetBadgePinSchema,
      response: SetBadgePinResponseSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      const auth = c.var.auth;
      if (auth?.kind !== 'session') throw new ForbiddenError();
      const session = { userId: auth.userId, sessionId: auth.sessionId, authTime: auth.authTime };
      return c.json(
        await setMyBadgePin(
          serviceContext(c),
          session,
          c.req.valid('param').staffId,
          c.req.valid('json'),
        ),
      );
    },
  );
  register(
    router,
    'me',
    {
      method: 'post',
      path: '/badges/{staffId}/not-me',
      summary: 'Report a badge PIN that was not mine',
      params: z.object({ staffId: z.string().min(1).max(64) }),
      body: BadgeNotMeRequestSchema,
      response: BadgeNotMeResponseSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      const auth = c.var.auth;
      if (auth?.kind !== 'session') throw new ForbiddenError();
      return c.json(
        await reportBadgePinNotMe(
          serviceContext(c),
          { userId: auth.userId, sessionId: auth.sessionId },
          c.req.valid('param').staffId,
          c.req.valid('json').badgeId,
        ),
      );
    },
  );
}
