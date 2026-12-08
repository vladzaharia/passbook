import type { OpenAPIHono } from '@hono/zod-openapi';
import {
  RetiredTagsSchema,
  RetireTagsSchema,
  TagListQuerySchema,
} from '../../../shared/contracts/nfc-tags.ts';
import type { AppBindings } from '../../platform/context.ts';
import { UnauthenticatedError } from '../../platform/errors.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { getOrgAccess } from '../orgs/access.ts';
import { orgActorOf } from '../orgs/org-actor.ts';
import { authOf, orgIdOf, tenantAuthorityOf } from '../passes/http.ts';
import { orgNotFound } from './route-access.ts';
import { retireAuthorityOf, retireTags } from './tags-retire.ts';

/**
 * `POST /nfc/tags/retire`: a session holding `scanning:manage`, or a key holding `nfc:keys`, live or test.
 * A key of another org, and one with no org, get the same 404 as a session outside the org.
 */
export function registerTagRetireRoutes(router: OpenAPIHono<AppBindings>): void {
  register(
    router,
    'nfc-tags',
    {
      method: 'post',
      path: '/tags/retire',
      summary: 'Retire tags in bulk',
      // The route proves the key scope; a session's `scanning:manage` is proved below.
      auth: { scope: 'nfc:keys', orgSso: 'scoped' },
      query: TagListQuerySchema.pick({ orgId: true }),
      body: RetireTagsSchema,
      response: RetiredTagsSchema,
    },
    async (c) => {
      const auth = authOf(c);
      const orgId = orgIdOf(auth, c.req.valid('query').orgId);
      const ctx = serviceContext(c);
      if (auth.kind === 'api_key') {
        if (auth.orgId !== orgId) throw orgNotFound();
      } else if (auth.kind !== 'session') throw new UnauthenticatedError();
      else if (!(await getOrgAccess(ctx, orgActorOf(auth), orgId))) throw orgNotFound();
      const authority = retireAuthorityOf(
        await tenantAuthorityOf(
          ctx,
          auth,
          orgId,
          auth.kind === 'api_key' ? 'org:manage' : 'scanning:manage',
        ),
      );
      return c.json(await retireTags(ctx, authority, c.req.valid('json')));
    },
  );
}
