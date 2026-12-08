import { OkSchema } from '../../../shared/contracts/common.ts';
import {
  ScreenArtIdParamsSchema,
  ScreenArtListQuerySchema,
  ScreenArtListSchema,
  ScreenArtPatchSchema,
  ScreenArtSchema,
  ScreenArtTenantImageParamsSchema,
} from '../../../shared/contracts/screen-art.ts';
import { POSTER_MESSAGES } from '../../../shared/copy/screen-art.ts';
import { type AuthContext, modeOf } from '../../platform/auth.ts';
import { ForbiddenError, NotFoundError, UnauthenticatedError } from '../../platform/errors.ts';
import type { createRouter } from '../../platform/openapi.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { getOrgAccess } from '../orgs/access.ts';
import { type C, orgIdOf, tenantAuthorityOf } from '../passes/http.ts';
import { deleteScreenArt, listScreenArt, patchScreenArt, screenArtImage } from './manage.ts';
import type { ScreenArtActor } from './ports.ts';
import { artTarget } from './repo.ts';
import { proveWriter } from './routes-posters.ts';

type Router = ReturnType<typeof createRouter>;
const TAG = 'screen-art';
/** Read routes prove the capability in the handler: a caller outside the org gets an empty page or a 404. */
const READ = { scope: 'scan-setup:read', orgSso: 'scoped' } as const;
/** No `feature`: rename, delete and the list keep working after a lapse; the handler gates what needs the feature. */
const WRITE = { scope: 'screen-art:write', orgSso: 'scoped' } as const;

const notFound = () =>
  new NotFoundError(POSTER_MESSAGES.SCREEN_ART_NOT_FOUND, 'SCREEN_ART_NOT_FOUND');

export function actorOf(auth: AuthContext | undefined): ScreenArtActor {
  if (auth?.kind === 'session') return { type: 'user', id: auth.userId };
  if (auth?.kind === 'api_key') return { type: 'api_key', id: auth.keyId };
  throw new UnauthenticatedError();
}

/** The org a row belongs to, once the caller is known to reach it; anyone else finds no such row. */
async function targetOrg(c: C, id: string): Promise<string> {
  const ctx = serviceContext(c);
  const target = await artTarget(ctx.env.DB, id);
  if (!target) throw notFound();
  const auth = c.var.auth;
  if (auth?.kind === 'api_key') {
    if (auth.orgId !== target.orgId) throw notFound();
  } else if (auth?.kind === 'session') {
    if (!(await getOrgAccess(ctx, auth.userId, target.orgId))) throw notFound();
  } else throw new UnauthenticatedError();
  return target.orgId;
}

async function writer(c: C, id: string) {
  const ctx = serviceContext(c);
  const orgId = await targetOrg(c, id);
  const auth = c.var.auth;
  if (modeOf(auth) !== 'live')
    throw new ForbiddenError(POSTER_MESSAGES.SCREEN_ART_LIVE_ONLY, 'SCREEN_ART_LIVE_ONLY');
  return { ctx, orgId, actor: actorOf(auth), authority: await proveWriter(ctx, auth, orgId) };
}

export function registerArtRoutes(router: Router): void {
  register(
    router,
    TAG,
    {
      method: 'get',
      path: '/',
      summary: 'List screen art',
      auth: READ,
      query: ScreenArtListQuerySchema,
      response: ScreenArtListSchema,
      codes: ['INVALID_CURSOR', 'ORG_REQUIRED'],
    },
    async (c) => {
      const ctx = serviceContext(c);
      const query = c.req.valid('query');
      const auth = c.var.auth as AuthContext;
      const orgId = orgIdOf(auth, query.orgId);
      try {
        await tenantAuthorityOf(ctx, auth, orgId, 'scanning:read');
      } catch (e) {
        if (e instanceof NotFoundError || e instanceof ForbiddenError)
          return c.json({ items: [], nextCursor: null });
        throw e;
      }
      return c.json(await listScreenArt(ctx, orgId, query));
    },
  );
  register(
    router,
    TAG,
    {
      method: 'get',
      path: '/{id}/image',
      summary: 'The stored image of one screen art row',
      auth: READ,
      params: ScreenArtTenantImageParamsSchema,
      binary: 'image/png',
      codes: ['SCREEN_ART_NOT_FOUND'],
    },
    async (c) => {
      const ctx = serviceContext(c);
      const id = c.req.valid('param').id;
      const orgId = await targetOrg(c, id);
      await tenantAuthorityOf(ctx, c.var.auth as AuthContext, orgId, 'scanning:read');
      const { art, body } = await screenArtImage(ctx, orgId, id);
      return c.body(body, 200, {
        'content-type': art.contentType,
        'content-disposition': 'inline; filename="screen-art"',
        'content-security-policy': "default-src 'none'; sandbox",
        'x-content-type-options': 'nosniff',
        'cache-control': 'private, max-age=300',
      });
    },
  );
  register(
    router,
    TAG,
    {
      method: 'patch',
      path: '/{id}',
      summary: 'Rename screen art or move a poster focus',
      auth: WRITE,
      params: ScreenArtIdParamsSchema,
      body: ScreenArtPatchSchema,
      response: ScreenArtSchema,
      codes: ['SCREEN_ART_NOT_FOUND', 'SCREEN_ART_UNKNOWN', 'SCREEN_ART_LIVE_ONLY'],
    },
    async (c) => {
      const id = c.req.valid('param').id;
      const w = await writer(c, id);
      const patch = c.req.valid('json');
      return c.json(
        await patchScreenArt(w.ctx, {
          orgId: w.orgId,
          id,
          actor: w.actor,
          authority: w.authority,
          name: patch.name,
          focus: patch.focus,
        }),
      );
    },
  );
  register(
    router,
    TAG,
    {
      method: 'delete',
      path: '/{id}',
      summary: 'Delete screen art',
      auth: WRITE,
      params: ScreenArtIdParamsSchema,
      response: OkSchema,
      codes: ['SCREEN_ART_NOT_FOUND', 'SCREEN_ART_LIVE_ONLY'],
    },
    async (c) => {
      const id = c.req.valid('param').id;
      const w = await writer(c, id);
      await deleteScreenArt(w.ctx, { orgId: w.orgId, id, actor: w.actor, authority: w.authority });
      return c.json({ ok: true as const });
    },
  );
}
