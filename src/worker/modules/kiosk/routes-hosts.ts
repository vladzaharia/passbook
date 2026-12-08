import { z } from 'zod';
import { IdParamSchema, IdSchema } from '../../../shared/contracts/common.ts';
import {
  ScanHostCreateSchema,
  ScanHostListSchema,
  ScanHostPatchSchema,
  ScanHostQuerySchema,
  ScanHostSchema,
} from '../../../shared/contracts/scan-hosts.ts';
import type { ApiKeyAuth, SessionAuth } from '../../platform/auth.ts';
import { limitBody } from '../../platform/body-limit.ts';
import { NotFoundError, UnauthenticatedError } from '../../platform/errors.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { getOrgAccess } from '../orgs/access.ts';
import { orgActorOf } from '../orgs/org-actor.ts';
import { type C, tenantAuthorityOf } from '../passes/http.ts';
import { orgOf } from '../scan/key-credentials.ts';
import {
  createHost,
  type HostActor,
  listHosts,
  noHost,
  requireHost,
  updateHostRow,
} from './hosts.ts';
import { hostOrgIdOf } from './repo-hosts.ts';

const TAG = 'scan-hosts';
const FEATURE = { key: 'scanning.selfCheckIn', testWaived: true } as const;
const READ = { scope: 'scan-setup:read', feature: FEATURE } as const;
const WRITE = {
  scope: 'scanning:write',
  capability: 'scanning:manage',
  feature: FEATURE,
} as const;

const OrgQuerySchema = z.object({ orgId: IdSchema.optional() });
const noOrg = () => new NotFoundError('Organization not found.', 'ORG_NOT_FOUND');

/** The caller for an org: a session by membership, or a key under its own principal; anyone else finds no org. */
async function caller(c: C, orgId: string, capability: 'scanning:read' | 'scanning:manage') {
  const ctx = serviceContext(c);
  const auth = c.var.auth as SessionAuth | ApiKeyAuth | undefined;
  if (auth?.kind === 'api_key') {
    if (auth.orgId !== orgId) throw noOrg();
  } else if (auth?.kind === 'session') {
    if (!(await getOrgAccess(ctx, orgActorOf(auth), orgId))) throw noOrg();
  } else throw new UnauthenticatedError();
  await tenantAuthorityOf(ctx, auth, orgId, capability);
  const actor: HostActor =
    auth.kind === 'api_key'
      ? { type: 'api_key', id: auth.keyId }
      : { type: 'user', id: auth.userId };
  return { ctx, mode: auth.mode, actor };
}

/** /api/v1/scan-hosts: the people a kiosk guest can say they are visiting. Per mode. */
export const scanHostsRoutes = createRouter();
scanHostsRoutes.use('*', limitBody(16 * 1024));

register(
  scanHostsRoutes,
  TAG,
  {
    method: 'get',
    path: '/',
    summary: 'List hosts',
    auth: READ,
    query: ScanHostQuerySchema.extend(OrgQuerySchema.shape),
    response: ScanHostListSchema,
  },
  async (c) => {
    const { orgId: given, ...q } = c.req.valid('query');
    const orgId = orgOf(c.var.auth, given);
    const w = await caller(c, orgId, 'scanning:read');
    return c.json(await listHosts(w.ctx, { ...q, orgId, mode: w.mode }));
  },
);

register(
  scanHostsRoutes,
  TAG,
  {
    method: 'post',
    path: '/',
    summary: 'Add a host',
    auth: WRITE,
    query: OrgQuerySchema,
    body: ScanHostCreateSchema,
    status: 201,
    response: ScanHostSchema,
  },
  async (c) => {
    const orgId = orgOf(c.var.auth, c.req.valid('query').orgId);
    const w = await caller(c, orgId, 'scanning:manage');
    return c.json(await createHost(w.ctx, w.actor, orgId, w.mode, c.req.valid('json')), 201);
  },
);

register(
  scanHostsRoutes,
  TAG,
  {
    method: 'patch',
    path: '/{id}',
    summary: 'Edit or deactivate a host',
    auth: WRITE,
    params: IdParamSchema,
    body: ScanHostPatchSchema,
    response: ScanHostSchema,
  },
  async (c) => {
    const { id } = c.req.valid('param');
    const foundOrg = await hostOrgIdOf(serviceContext(c).env.DB, id);
    if (!foundOrg) throw noHost();
    const w = await caller(c, foundOrg, 'scanning:manage').catch((e: unknown) => {
      throw e instanceof NotFoundError ? noHost() : e;
    });
    const row = await requireHost(w.ctx, id, foundOrg, w.mode);
    return c.json(await updateHostRow(w.ctx, w.actor, row, c.req.valid('json')));
  },
);
