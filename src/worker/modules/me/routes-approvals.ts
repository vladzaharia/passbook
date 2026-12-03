import { z } from 'zod';
import { OkSchema } from '../../../shared/contracts/index.ts';
import { MyApprovalSchema, MyApprovalsSchema } from '../../../shared/contracts/my-approvals.ts';
import { ApprovalNotMeSchema } from '../../../shared/contracts/scan-badges.ts';
import { currentUserId } from '../../platform/auth.ts';
import { UnauthenticatedError } from '../../platform/errors.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { getMyApproval, listMyApprovals } from '../scan/approvals-list.ts';
import { disownOverride } from '../scan/override-not-me.ts';

type Router = ReturnType<typeof createRouter>;

/** Not me: a Manager disowns an in-person override their badge approved. */
export function registerMyApprovals(router: Router): void {
  register(
    router,
    'me',
    {
      method: 'get',
      path: '/approvals',
      summary: 'Overrides approved with my badge',
      response: MyApprovalsSchema,
    },
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      return c.json(await listMyApprovals(serviceContext(c), currentUserId(c)));
    },
  );
  register(
    router,
    'me',
    {
      method: 'get',
      path: '/approvals/{id}',
      summary: 'One override approved with my badge',
      params: z.object({ id: z.string().min(1).max(64) }),
      response: MyApprovalSchema,
    },
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      return c.json(
        await getMyApproval(serviceContext(c), currentUserId(c), c.req.valid('param').id),
      );
    },
  );
  register(
    router,
    'me',
    {
      method: 'post',
      path: '/approvals/{id}/not-me',
      summary: 'Say an approval made with my badge was not me',
      params: z.object({ id: z.string().min(1).max(64) }),
      body: ApprovalNotMeSchema,
      response: OkSchema,
    },
    async (c) => {
      c.header('Cache-Control', 'no-store');
      const auth = c.var.auth;
      if (auth?.kind !== 'session') throw new UnauthenticatedError();
      return c.json(
        await disownOverride(
          serviceContext(c),
          { userId: currentUserId(c), sessionIdHash: auth.sessionId },
          c.req.valid('param').id,
          c.req.valid('json'),
        ),
      );
    },
  );
}
