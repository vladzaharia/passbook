import { z } from 'zod';
import {
  IdParamSchema,
  IdSchema,
  PageQuerySchema,
  pageOf,
} from '../../../shared/contracts/common.ts';
import {
  AgreementCreateSchema,
  AgreementListQuerySchema,
  AgreementListSchema,
  AgreementPatchSchema,
  AgreementSchema,
  AgreementVersionCreateSchema,
  AgreementVersionPatchSchema,
  AgreementVersionSchema,
} from '../../../shared/contracts/scan-agreements.ts';
import type { ApiKeyAuth, SessionAuth } from '../../platform/auth.ts';
import { limitBody } from '../../platform/body-limit.ts';
import { NotFoundError, UnauthenticatedError } from '../../platform/errors.ts';
import { createRouter, guard, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { getOrgAccess } from '../orgs/access.ts';
import { orgActorOf } from '../orgs/org-actor.ts';
import { type C, requireTenantSession, tenantAuthorityOf } from '../passes/http.ts';
import { orgOf } from '../scan/key-credentials.ts';
import { agreementById } from './repo.ts';
import {
  type Actor,
  addVersion,
  createAgreement,
  editVersion,
  listAgreements,
  listVersions,
  noAgreement,
  publishVersion,
  readAgreement,
  requireAgreement,
  updateAgreement,
} from './service.ts';

const TAG = 'scan-agreements';
const READ = { scope: 'scan-setup:read' } as const;
const WRITE = { scope: 'scanning:write', capability: 'scanning:manage' } as const;

/** A session names its org; a key acts in its own. */
const OrgQuerySchema = z.object({ orgId: IdSchema.optional() });
const VersionParamSchema = IdParamSchema.extend({ v: z.coerce.number().int().min(1) });
const VersionListSchema = pageOf(AgreementVersionSchema);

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
  const actor: Actor =
    auth.kind === 'api_key'
      ? { type: 'api_key', id: auth.keyId }
      : { type: 'user', id: auth.userId };
  return { ctx, mode: auth.mode, actor };
}

/** By-id access: an agreement of another org or the other mode is not found. */
async function ofAgreement(c: C, id: string, capability: 'scanning:read' | 'scanning:manage') {
  const found = await agreementById(serviceContext(c).env.DB, id);
  if (!found) throw noAgreement();
  const w = await caller(c, found.orgId, capability).catch((e: unknown) => {
    throw e instanceof NotFoundError ? noAgreement() : e;
  });
  return { ...w, row: await requireAgreement(w.ctx, id, found.orgId, w.mode) };
}

/** /api/v1/scan-agreements: the agreements and waivers a kiosk asks a walk-in to sign. Per mode. */
export const scanAgreementsRoutes = createRouter();
// 20,000 characters of body, up to 6 bytes each once JSON-escaped, plus the rest of the request.
scanAgreementsRoutes.use('*', limitBody(128 * 1024));

register(
  scanAgreementsRoutes,
  TAG,
  {
    method: 'get',
    path: '/',
    summary: 'List agreements',
    auth: READ,
    query: AgreementListQuerySchema.extend(OrgQuerySchema.shape),
    response: AgreementListSchema,
  },
  async (c) => {
    const { orgId: given, ...q } = c.req.valid('query');
    const orgId = orgOf(c.var.auth, given);
    try {
      const w = await caller(c, orgId, 'scanning:read');
      return c.json(await listAgreements(w.ctx, { ...q, orgId, mode: w.mode }));
    } catch (e) {
      if (e instanceof NotFoundError) return c.json({ items: [], nextCursor: null });
      throw e;
    }
  },
);

register(
  scanAgreementsRoutes,
  TAG,
  {
    method: 'post',
    path: '/',
    summary: 'Create an agreement',
    auth: WRITE,
    query: OrgQuerySchema,
    body: AgreementCreateSchema,
    status: 201,
    response: AgreementSchema,
  },
  async (c) => {
    const orgId = orgOf(c.var.auth, c.req.valid('query').orgId);
    const w = await caller(c, orgId, 'scanning:manage');
    return c.json(await createAgreement(w.ctx, w.actor, orgId, w.mode, c.req.valid('json')), 201);
  },
);

register(
  scanAgreementsRoutes,
  TAG,
  {
    method: 'get',
    path: '/{id}',
    summary: 'One agreement',
    auth: READ,
    params: IdParamSchema,
    response: AgreementSchema,
  },
  async (c) => {
    const w = await ofAgreement(c, c.req.valid('param').id, 'scanning:read');
    return c.json(await readAgreement(w.ctx, w.row));
  },
);

register(
  scanAgreementsRoutes,
  TAG,
  {
    method: 'patch',
    path: '/{id}',
    summary: 'Edit or archive an agreement',
    auth: WRITE,
    params: IdParamSchema,
    body: AgreementPatchSchema,
    response: AgreementSchema,
  },
  async (c) => {
    const w = await ofAgreement(c, c.req.valid('param').id, 'scanning:manage');
    return c.json(await updateAgreement(w.ctx, w.actor, w.row, c.req.valid('json')));
  },
);

register(
  scanAgreementsRoutes,
  TAG,
  {
    method: 'get',
    path: '/{id}/versions',
    summary: 'List the versions of an agreement',
    auth: READ,
    params: IdParamSchema,
    query: PageQuerySchema,
    response: VersionListSchema,
  },
  async (c) => {
    const w = await ofAgreement(c, c.req.valid('param').id, 'scanning:read');
    return c.json(await listVersions(w.ctx, w.row, c.req.valid('query')));
  },
);

register(
  scanAgreementsRoutes,
  TAG,
  {
    method: 'post',
    path: '/{id}/versions',
    summary: 'Add a draft version',
    auth: WRITE,
    params: IdParamSchema,
    body: AgreementVersionCreateSchema,
    status: 201,
    response: AgreementVersionSchema,
  },
  async (c) => {
    const w = await ofAgreement(c, c.req.valid('param').id, 'scanning:manage');
    return c.json(await addVersion(w.ctx, w.actor, w.row, c.req.valid('json')), 201);
  },
);

register(
  scanAgreementsRoutes,
  TAG,
  {
    method: 'patch',
    path: '/{id}/versions/{v}',
    summary: 'Edit a draft version',
    auth: WRITE,
    params: VersionParamSchema,
    body: AgreementVersionPatchSchema,
    response: AgreementVersionSchema,
  },
  async (c) => {
    const { id, v } = c.req.valid('param');
    const w = await ofAgreement(c, id, 'scanning:manage');
    return c.json(await editVersion(w.ctx, w.actor, w.row, v, c.req.valid('json')));
  },
);

register(
  scanAgreementsRoutes,
  TAG,
  {
    method: 'post',
    path: '/{id}/versions/{v}/publish',
    summary: 'Publish a version',
    auth: WRITE,
    params: VersionParamSchema,
    response: AgreementSchema,
  },
  async (c) => {
    const { id, v } = c.req.valid('param');
    const w = await ofAgreement(c, id, 'scanning:manage');
    return c.json(await publishVersion(w.ctx, w.actor, w.row, v));
  },
);

// Every route above declares its own `auth`; a route added without one is for a console session.
guard(scanAgreementsRoutes, requireTenantSession);
