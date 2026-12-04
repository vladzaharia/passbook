import type { Context } from 'hono';
import {
  BrandImageDownloadParamSchema,
  BrandImageParamSchema,
  BrandListQuerySchema,
  BrandListSchema,
  BrandParamSchema,
  BrandSchema,
  CreateBrandSchema,
  UpdateBrandSchema,
} from '../../../shared/contracts/brands.ts';
import { OrgIdParamSchema } from '../../../shared/contracts/identities.ts';
import { UploadBrandingImageSchema } from '../../../shared/contracts/orgs.ts';
import type { AppBindings } from '../../platform/context.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { idempotentJson, principalOf } from '../../platform/idempotency.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { peekBody, STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import { requestActor } from '../audit/http.ts';
import { assertOrgBoundKey } from '../orgs/pass-setup-write.ts';
import { authOf, tenantAuthorityOf } from '../passes/http.ts';
import { deleteBrandImage, getBrandImage, putBrandImage } from './images.ts';
import {
  createBrand,
  listOrgBrands,
  patchBrand,
  readBrand,
  removeBrand,
  renameNeedsStepUp,
} from './service.ts';

/** Mount at /api/v1/orgs, ahead of `orgsRoutes`. A key reads with `org:read` and writes with `brand:manage`. */
export const brandsRoutes = createRouter();

const READ = { scope: ['org:read', 'brand:manage'], capability: 'org:read' } as const;
const WRITE = { scope: ['brand:manage'], capability: 'org:manage' } as const;
/** Renaming a brand that has a live identity changes what Apple and Google show: a person steps up. */
const WRITE_RENAME = {
  ...WRITE,
  stepUp: {
    maxAgeSec: STEP_UP_SECONDS,
    when: async (c: Context<AppBindings>) => {
      const orgId = c.req.param('orgId') ?? '';
      const ctx = serviceContext(c);
      try {
        // Only a manager of the org learns anything from whether this asks.
        await tenantAuthorityOf(ctx, authOf(c), orgId, 'org:manage');
      } catch (error) {
        if (error instanceof ForbiddenError) return false;
        throw error;
      }
      const { name } = await peekBody(c);
      return renameNeedsStepUp(
        ctx,
        orgId,
        c.req.param('brandId') ?? '',
        typeof name === 'string' ? name : undefined,
      );
    },
  },
} as const;

register(
  brandsRoutes,
  'brands',
  {
    method: 'get',
    path: '/{orgId}/brands',
    summary: 'List the organization and its brands, with the identity slots in use',
    params: OrgIdParamSchema,
    query: BrandListQuerySchema,
    response: BrandListSchema,
    auth: READ,
  },
  async (c) => {
    const { orgId } = c.req.valid('param');
    const ctx = serviceContext(c);
    await tenantAuthorityOf(ctx, authOf(c), orgId, 'org:read');
    return c.json(await listOrgBrands(ctx, orgId, c.req.valid('query')));
  },
);

register(
  brandsRoutes,
  'brands',
  {
    method: 'post',
    path: '/{orgId}/brands',
    summary: 'Create a brand; it takes a slot of the identity limit (Idempotency-Key)',
    params: OrgIdParamSchema,
    body: CreateBrandSchema,
    status: 201,
    response: BrandSchema,
    auth: { ...WRITE, stepUp: { maxAgeSec: STEP_UP_SECONDS } },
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
    params: BrandParamSchema,
    body: UpdateBrandSchema,
    response: BrandSchema,
    auth: WRITE_RENAME,
  },
  async (c) => {
    const { orgId, brandId } = c.req.valid('param');
    const ctx = serviceContext(c);
    const auth = authOf(c);
    assertOrgBoundKey(await tenantAuthorityOf(ctx, auth, orgId, 'org:manage'));
    const body = c.req.valid('json');
    // A session was asked to step up by the route; a key is never asked, so it must hold the identity grant.
    if (
      auth.kind === 'api_key' &&
      !auth.scopes.includes('identities:write') &&
      (await renameNeedsStepUp(ctx, orgId, brandId, body.name))
    )
      throw new ForbiddenError('The API key lacks the identities:write scope.', 'MISSING_SCOPE');
    return c.json(await patchBrand(ctx, requestActor(c), orgId, brandId, body));
  },
);

register(
  brandsRoutes,
  'brands',
  {
    method: 'delete',
    path: '/{orgId}/brands/{brandId}',
    summary: 'Archive a brand and free its slot; refused while templates use it',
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

register(
  brandsRoutes,
  'brands',
  {
    method: 'put',
    path: '/{orgId}/brands/{brandId}/branding/{slot}',
    summary:
      'Upload the brand logo or icon (@3x PNG; @2x derived), same rules as the organization’s',
    params: BrandImageParamSchema,
    body: UploadBrandingImageSchema,
    response: BrandSchema,
    auth: WRITE,
  },
  async (c) => {
    const { orgId, brandId, slot } = c.req.valid('param');
    const ctx = serviceContext(c);
    assertOrgBoundKey(await tenantAuthorityOf(ctx, authOf(c), orgId, 'org:manage'));
    await putBrandImage(ctx, requestActor(c), orgId, brandId, slot, c.req.valid('json'));
    return c.json(await readBrand(ctx, orgId, brandId));
  },
);

register(
  brandsRoutes,
  'brands',
  {
    method: 'delete',
    path: '/{orgId}/brands/{brandId}/branding/{slot}',
    summary: 'Remove the brand logo or icon',
    params: BrandImageParamSchema,
    response: BrandSchema,
    auth: WRITE,
  },
  async (c) => {
    const { orgId, brandId, slot } = c.req.valid('param');
    const ctx = serviceContext(c);
    assertOrgBoundKey(await tenantAuthorityOf(ctx, authOf(c), orgId, 'org:manage'));
    await deleteBrandImage(ctx, requestActor(c), orgId, brandId, slot);
    return c.json(await readBrand(ctx, orgId, brandId));
  },
);

register(
  brandsRoutes,
  'brands',
  {
    method: 'get',
    path: '/{orgId}/brands/{brandId}/branding/{slot}/{scale}',
    summary: 'Download the brand logo or icon',
    params: BrandImageDownloadParamSchema,
    auth: READ,
  },
  async (c) => {
    const { orgId, brandId, slot, scale } = c.req.valid('param');
    const ctx = serviceContext(c);
    await tenantAuthorityOf(ctx, authOf(c), orgId, 'org:read');
    const bytes = await getBrandImage(ctx, orgId, brandId, slot, scale === '3x' ? 3 : 2);
    return c.body(bytes, 200, {
      'content-type': 'image/png',
      'cache-control': 'private, no-cache',
      'x-content-type-options': 'nosniff',
    });
  },
);
