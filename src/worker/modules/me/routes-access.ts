import { MyAccessSchema } from '../../../shared/contracts/index.ts';
import { currentUserId } from '../../platform/auth.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { readMyAccess } from './service-access.ts';

type Router = ReturnType<typeof createRouter>;

/** Own data only: platform roles, then each organization with plan, roles, areas and staff link. */
export function registerMyAccess(router: Router): void {
  register(
    router,
    'me',
    {
      method: 'get',
      path: '/access',
      summary: 'What I have access to',
      response: MyAccessSchema,
    },
    async (c) => {
      c.header('cache-control', 'no-store');
      return c.json(
        await readMyAccess(
          serviceContext(c),
          currentUserId(c),
          c.var.auth?.kind === 'session' ? c.var.auth.roles : [],
        ),
      );
    },
  );
}
