import type { Context } from 'hono';
import { ApprovalReceiptsSchema, MyBadgesSchema } from '../../../shared/contracts/scan-badges.ts';
import { currentUserId } from '../../platform/auth.ts';
import type { AppBindings } from '../../platform/context.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { listMyApprovals, listMyBadges } from './service-badges.ts';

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
      method: 'get',
      path: '/approvals',
      summary: 'Overrides approved with my badge',
      response: ApprovalReceiptsSchema,
    },
    async (c: C) => {
      c.header('cache-control', 'private, no-store');
      return c.json(await listMyApprovals(serviceContext(c), currentUserId(c)));
    },
  );
}
