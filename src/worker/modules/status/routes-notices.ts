import {
  DismissNoticeSchema,
  OrgNoticeListSchema,
  OrgNoticeParamSchema,
  OrgNoticesParamSchema,
} from '../../../shared/contracts/status.ts';
import type { AuthContext } from '../../platform/auth.ts';
import { ForbiddenError, NotFoundError } from '../../platform/errors.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { type ServiceContext, serviceContext } from '../../platform/service-context.ts';
import { authOf, tenantAuthorityOf } from '../passes/http.ts';
import { listOrgNotices } from './notices.ts';
import { dismissNotice } from './notices-dismiss.ts';

/** Mount at /api/v1/orgs, ahead of the session-only org routes. */
export const orgNoticeRoutes = createRouter();

/** Never cached: a note withdrawn or updated is gone or new on the next read. */
orgNoticeRoutes.use('/:id/notices', async (c, next) => {
  await next();
  c.header('cache-control', 'no-store');
});

/** Another org's id answers 404, as an unknown one does. */
async function authorize(ctx: ServiceContext, auth: AuthContext, orgId: string): Promise<void> {
  try {
    await tenantAuthorityOf(ctx, auth, orgId, 'org:read');
  } catch (error) {
    if (error instanceof ForbiddenError)
      throw new NotFoundError('Organization not found.', 'ORG_NOT_FOUND');
    throw error;
  }
}

register(
  orgNoticeRoutes,
  'status',
  {
    method: 'get',
    path: '/{id}/notices',
    summary: 'Platform notices for an organization: platform-wide and aimed at it',
    params: OrgNoticesParamSchema,
    response: OrgNoticeListSchema,
    auth: { scope: 'org:read', capability: 'org:read' },
    codes: ['ORG_NOT_FOUND'],
  },
  async (c) => {
    const ctx = serviceContext(c);
    const auth = authOf(c);
    const { id } = c.req.valid('param');
    await authorize(ctx, auth, id);
    return c.json(await listOrgNotices(ctx, id, auth.kind === 'session' ? auth.userId : null));
  },
);

register(
  orgNoticeRoutes,
  'status',
  {
    method: 'put',
    path: '/{id}/notices/{noticeId}/dismissal',
    summary: 'Close a notice for you until it has a new update',
    params: OrgNoticeParamSchema,
    body: DismissNoticeSchema,
    status: 204,
    auth: { human: true, orgSso: 'scoped' },
    codes: ['ORG_NOT_FOUND', 'NOTICE_NOT_FOUND', 'NOTICE_CHANGED', 'NOTICE_NOT_DISMISSABLE'],
  },
  async (c) => {
    const ctx = serviceContext(c);
    const auth = authOf(c);
    const { id, noticeId } = c.req.valid('param');
    await authorize(ctx, auth, id);
    if (auth.kind !== 'session') throw new ForbiddenError();
    await dismissNotice(ctx, {
      orgId: id,
      userId: auth.userId,
      noticeId,
      updateId: c.req.valid('json').updateId,
    });
    return c.body(null, 204);
  },
);
