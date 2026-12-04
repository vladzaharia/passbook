import {
  CatalogDiffQuerySchema,
  CatalogDiffSchema,
  CatalogDraftSchema,
  CatalogPatchSchema,
  CatalogValidationSchema,
  CatalogVersionParamSchema,
} from '../../../shared/contracts/index.ts';
import { platformActorOf } from '../../platform/actor.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import {
  createDraft,
  diffAgainstCurrent,
  patchDraft,
  validateVersion,
} from './service-catalog-draft.ts';

/** Mount at /api/v1/platform/catalog, beside the read routes. */
export const catalogDraftRoutes = createRouter();

const auth = { platform: 'platform:catalog', key: true } as const;

register(
  catalogDraftRoutes,
  'catalog',
  {
    method: 'post',
    auth,
    path: '/versions',
    summary: 'Start a draft: a copy of the current published version',
    response: CatalogDraftSchema,
    status: 201,
    codes: ['CATALOG_NOT_FOUND', 'CATALOG_DRAFT_EXISTS'],
  },
  async (c) => {
    const draft = await createDraft(
      serviceContext(c),
      platformActorOf(c, { scope: 'platform:catalog' }),
    );
    c.header('etag', draft.etag);
    return c.json(draft, 201);
  },
);

register(
  catalogDraftRoutes,
  'catalog',
  {
    method: 'patch',
    auth,
    path: '/versions/{id}',
    summary:
      'Edit a draft; send its etag in If-Match. planValues sets a value (null is No limit on a limit), removeValues drops one',
    params: CatalogVersionParamSchema,
    body: CatalogPatchSchema,
    response: CatalogDraftSchema,
    codes: [
      'CATALOG_NOT_FOUND',
      'CATALOG_NOT_DRAFT',
      'CATALOG_VERSION_CONFLICT',
      'CATALOG_PATCH_UNKNOWN',
      'CATALOG_PATCH_INVALID',
      'IF_MATCH_REQUIRED',
    ],
  },
  async (c) => {
    const draft = await patchDraft(
      serviceContext(c),
      platformActorOf(c, { scope: 'platform:catalog' }),
      c.req.valid('param').id,
      c.req.header('if-match'),
      c.req.valid('json'),
    );
    c.header('etag', draft.etag);
    return c.json(draft);
  },
);

register(
  catalogDraftRoutes,
  'catalog',
  {
    method: 'post',
    auth,
    path: '/versions/{id}/validate',
    summary: 'Check a version against the catalog rules; only errors block a publish',
    params: CatalogVersionParamSchema,
    response: CatalogValidationSchema,
    codes: ['CATALOG_NOT_FOUND'],
  },
  async (c) => c.json(await validateVersion(serviceContext(c), c.req.valid('param').id)),
);

register(
  catalogDraftRoutes,
  'catalog',
  {
    method: 'get',
    auth,
    path: '/versions/{id}/diff',
    summary: 'The cells that differ from the current published version',
    params: CatalogVersionParamSchema,
    query: CatalogDiffQuerySchema,
    response: CatalogDiffSchema,
    codes: ['CATALOG_NOT_FOUND'],
  },
  async (c) => c.json(await diffAgainstCurrent(serviceContext(c), c.req.valid('param').id)),
);
