import type { Context } from 'hono';
import { Hono } from 'hono';
import type { z } from 'zod';
import {
  ScimGroupBodySchema,
  ScimIdSchema,
  ScimPatchSchema,
  ScimUserBodySchema,
} from '../../../shared/contracts/org-scim.ts';
import { limitBody } from '../../platform/body-limit.ts';
import type { AppBindings } from '../../platform/context.ts';
import { BadRequestError, NotFoundError } from '../../platform/errors.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { orgScimAuth } from './auth.ts';
import * as repo from './repo.ts';
import * as groups from './service-groups.ts';
import * as users from './service.ts';
import { eqFilter, groupResource, listResponse, pageOf, scimJson, userResource } from './wire.ts';

/**
 * An org's directory push (SCIM 2.0), mounted at `/scim/orgs/:id/v2`: users create invited memberships only,
 * deactivating or deleting one removes the membership, and groups carry members. Not in the OpenAPI document:
 * only the org's directory calls it.
 */
export const orgScimRoutes = new Hono<AppBindings>();
orgScimRoutes.use('*', orgScimAuth);
orgScimRoutes.use('*', limitBody(256 * 1024));

type C = Context<AppBindings>;

async function bodyOf<T extends z.ZodType>(c: C, schema: T): Promise<z.output<T>> {
  let json: unknown;
  try {
    json = JSON.parse(await c.req.text());
  } catch {
    throw new BadRequestError('The request is not valid JSON.', 'SCIM_INVALID');
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new BadRequestError('The request body is not valid.', 'SCIM_INVALID');
  return parsed.data;
}

const idOf = (c: C): string => {
  const parsed = ScimIdSchema.safeParse(c.req.param('rid'));
  if (!parsed.success) throw new NotFoundError();
  return parsed.data;
};
const orgOf = (c: C): string => c.req.param('id') ?? '';

async function list(c: C, kind: 'user' | 'group') {
  const filter = eqFilter(
    c.req.query('filter'),
    kind === 'user'
      ? { userName: 'email', externalId: 'external_id' }
      : { displayName: 'display_name', externalId: 'external_id' },
  );
  if (filter === 'invalid') throw new BadRequestError('Unsupported filter.', 'SCIM_INVALID_FILTER');
  const page = pageOf(c.req.query('startIndex'), c.req.query('count'));
  const [rows, total] = await repo.listLinks(c.env.DB, orgOf(c), kind, filter, page);
  const resource = kind === 'user' ? userResource : groupResource;
  return scimJson(
    listResponse(
      rows.map((r) => resource(orgOf(c), r)),
      total?.n ?? 0,
      page.start,
    ),
  );
}

orgScimRoutes.get('/Users', (c) => list(c, 'user'));
orgScimRoutes.get('/Groups', (c) => list(c, 'group'));

orgScimRoutes.post('/Users', async (c) => {
  const link = await users.createUser(
    serviceContext(c),
    c.var.scimCaller,
    await bodyOf(c, ScimUserBodySchema),
  );
  return scimJson(userResource(orgOf(c), link), 201);
});
orgScimRoutes.get('/Users/:rid', async (c) =>
  scimJson(
    userResource(orgOf(c), await users.userOf(serviceContext(c), c.var.scimCaller, idOf(c))),
  ),
);
orgScimRoutes.put('/Users/:rid', async (c) =>
  scimJson(
    userResource(
      orgOf(c),
      await users.replaceUser(
        serviceContext(c),
        c.var.scimCaller,
        idOf(c),
        await bodyOf(c, ScimUserBodySchema),
      ),
    ),
  ),
);
orgScimRoutes.patch('/Users/:rid', async (c) =>
  scimJson(
    userResource(
      orgOf(c),
      await users.patchUser(
        serviceContext(c),
        c.var.scimCaller,
        idOf(c),
        (await bodyOf(c, ScimPatchSchema)).Operations,
      ),
    ),
  ),
);
orgScimRoutes.delete('/Users/:rid', async (c) => {
  await users.deleteUser(serviceContext(c), c.var.scimCaller, idOf(c));
  return new Response(null, { status: 204 });
});

orgScimRoutes.post('/Groups', async (c) =>
  scimJson(
    groupResource(
      orgOf(c),
      await groups.createGroup(
        serviceContext(c),
        c.var.scimCaller,
        await bodyOf(c, ScimGroupBodySchema),
      ),
    ),
    201,
  ),
);
orgScimRoutes.get('/Groups/:rid', async (c) =>
  scimJson(
    groupResource(orgOf(c), await groups.groupOf(serviceContext(c), c.var.scimCaller, idOf(c))),
  ),
);
orgScimRoutes.put('/Groups/:rid', async (c) =>
  scimJson(
    groupResource(
      orgOf(c),
      await groups.replaceGroup(
        serviceContext(c),
        c.var.scimCaller,
        idOf(c),
        await bodyOf(c, ScimGroupBodySchema),
      ),
    ),
  ),
);
orgScimRoutes.patch('/Groups/:rid', async (c) =>
  scimJson(
    groupResource(
      orgOf(c),
      await groups.patchGroup(
        serviceContext(c),
        c.var.scimCaller,
        idOf(c),
        (await bodyOf(c, ScimPatchSchema)).Operations,
      ),
    ),
  ),
);
orgScimRoutes.delete('/Groups/:rid', async (c) => {
  await groups.deleteGroup(serviceContext(c), c.var.scimCaller, idOf(c));
  return new Response(null, { status: 204 });
});
