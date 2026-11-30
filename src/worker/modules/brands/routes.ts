import {
  BrandListSchema,
  BrandParamSchema,
  BrandSchema,
  CreateBrandSchema,
  UpdateBrandSchema,
} from '../../../shared/contracts/brands.ts';
import { OrgIdParamSchema } from '../../../shared/contracts/identities.ts';
import { idempotentJson, principalOf } from '../../platform/idempotency.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { requestActor } from '../audit/http.ts';
import { assertOrgBoundKey } from '../orgs/pass-setup-write.ts';
import { authOf, tenantAuthorityOf } from '../passes/http.ts';
import { createBrand, listOrgBrands, patchBrand, readBrand, removeBrand } from './service.ts';

/** Mount at /api/v1/orgs, ahead of `orgsRoutes`. A key reads with `org:read` and writes with `brand:manage`. */
export const brandsRoutes = createRouter();

const READ = { scope: ['org:read', 'brand:manage'], capability: 'org:read' } as const;
const WRITE = { scope: ['brand:manage'], capability: 'org:manage' } as const;

register(
  brandsRoutes,
  'brands',
  {
    method: 'get',
    path: '/{orgId}/brands',
    summary: 'List the organization and its brands, with the identity slots in use',
    description:
      'Returns the organization first (id null, default true), then its brands, and the identity.managed slots in use. Needs org:read or brand:manage.',
    params: OrgIdParamSchema,
    response: BrandListSchema,
    auth: READ,
  },
  async (c) => {
    const { orgId } = c.req.valid('param');
    const ctx = serviceContext(c);
    await tenantAuthorityOf(ctx, authOf(c), orgId, 'org:read');
    return c.json(await listOrgBrands(ctx, orgId));
  },
);

register(
  brandsRoutes,
  'brands',
  {
    method: 'post',
    path: '/{orgId}/brands',
    summary: 'Create a brand; it takes a slot of the identity limit (Idempotency-Key)',
    description:
      'Creates a brand. The organization holds one slot of identity.managed and each active brand another, so a limit of 3 allows 2 brands; past that it answers 403 FEATURE_LIMIT_REACHED. Needs brand:manage.',
    params: OrgIdParamSchema,
    body: CreateBrandSchema,
    status: 201,
    response: BrandSchema,
    auth: WRITE,
  },
  async (c) => {
    const { orgId } = c.req.valid('param');
    const body = c.req.valid('json');
    const ctx = serviceContext(c);
    const auth = authOf(c);
    assertOrgBoundKey(await tenantAuthorityOf(ctx, auth, orgId, 'org:manage'));
    return idempotentJson(
      c,
      ctx,
      {
        orgId,
        mode: auth.kind === 'scanner' ? 'live' : auth.mode,
        principal: principalOf(auth),
        body,
      },
      201,
      () => createBrand(ctx, requestActor(c), orgId, body),
    );
  },
);

register(
  brandsRoutes,
  'brands',
  {
    method: 'get',
    path: '/{orgId}/brands/{brandId}',
    summary: 'Read a brand',
    description:
      'Returns one brand of the organization; another organization's brand is 404 BRAND_NOT_FOUND.',
    params: BrandParamSchema,
    response: BrandSchema,
    auth: READ,
  },
  async (c) => {
    const { orgId, brandId } = c.req.valid('param');
    const ctx = serviceContext(c);
    await tenantAuthorityOf(ctx, authOf(c), orgId, 'org:read');
    return c.json(await readBrand(ctx, orgId, brandId));
  },
);

register(
  brandsRoutes,
  'brands',
  {
    method: 'patch',
    path: '/{orgId}/brands/{brandId}',
    summary: 'Change a brand’s name or look; expectedRevision guards against a stale edit',
    description:
      'Changes the name or the look overrides. Send the revision you read as expectedRevision; a stale one answers 409 BRAND_CHANGED. Needs brand:manage.',
    params: BrandParamSchema,
    body: UpdateBrandSchema,
    response: BrandSchema,
    auth: WRITE,
  },
  async (c) => {
    const { orgId, brandId } = c.req.valid('param');
    const ctx = serviceContext(c);
    assertOrgBoundKey(await tenantAuthorityOf(ctx, authOf(c), orgId, 'org:manage'));
    return c.json(await patchBrand(ctx, requestActor(c), orgId, brandId, c.req.valid('json')));
  },
);

register(
  brandsRoutes,
  'brands',
  {
    method: 'delete',
    path: '/{orgId}/brands/{brandId}',
    summary: 'Archive a brand and free its slot; refused while templates use it',
    description:
      'Archives the brand and frees its slot. Answers 409 BRAND_IN_USE while a template uses it. Needs brand:manage.',
    params: BrandParamSchema,
    response: BrandSchema,
    auth: WRITE,
  },
  async (c) => {
    const { orgId, brandId } = c.req.valid('param');
    const ctx = serviceContext(c);
    assertOrgBoundKey(await tenantAuthorityOf(ctx, authOf(c), orgId, 'org:manage'));
    return c.json(await removeBrand(ctx, requestActor(c), orgId, brandId));
  },
);
