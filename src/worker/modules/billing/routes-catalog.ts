import {
  CatalogDraftSchema,
  CatalogVersionListSchema,
  CatalogVersionParamSchema,
  CursorQuerySchema,
  PublicCatalogSchema,
} from '../../../shared/contracts/index.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { clientRatePrefix, enforceRateLimit } from '../../platform/rate-limit.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { getCatalogVersion, getPublicCatalog, listCatalogVersions } from './service-catalog.ts';
import { catalogEtag } from './service-catalog-draft.ts';

/** Mount at /api/v1/catalog. */
export const catalogPublicRoutes = createRouter();

register(
  catalogPublicRoutes,
  'catalog',
  {
    method: 'get',
    path: '/',
    summary: 'The current catalog: sellable plans, add-ons and listed pricing rows',
    public: true,
    response: PublicCatalogSchema,
    codes: ['CATALOG_NOT_FOUND'],
  },
  async (c) => {
    await enforceRateLimit(c.env, 'RL_PUBLIC', `catalog:${clientRatePrefix(c)}`);
    c.header('cache-control', 'public, max-age=60');
    return c.json(await getPublicCatalog(serviceContext(c)));
  },
);

/** Mount at /api/v1/platform/catalog. */
export const catalogPlatformRoutes = createRouter();

register(
  catalogPlatformRoutes,
  'catalog',
  {
    method: 'get',
    auth: { platform: 'platform:catalog', key: true },
    path: '/versions',
    summary: 'Catalog versions, newest first',
    query: CursorQuerySchema,
    response: CatalogVersionListSchema,
  },
  async (c) => c.json(await listCatalogVersions(serviceContext(c), c.req.valid('query').cursor)),
);

register(
  catalogPlatformRoutes,
  'catalog',
  {
    method: 'get',
    auth: { platform: 'platform:catalog', key: true },
    path: '/versions/{id}',
    summary: 'One catalog version with every row and the per-plan entitlement values',
    params: CatalogVersionParamSchema,
    response: CatalogDraftSchema,
    codes: ['CATALOG_NOT_FOUND'],
  },
  async (c) => {
    const detail = await getCatalogVersion(serviceContext(c), c.req.valid('param').id);
    const etag = await catalogEtag(detail);
    c.header('etag', etag);
    return c.json({ ...detail, etag });
  },
);
