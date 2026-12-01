import { CatalogVersionParamSchema } from '../../../shared/contracts/catalog.ts';
import {
  CatalogPublishStatusSchema,
  PublishCatalogSchema,
} from '../../../shared/contracts/catalog-publish.ts';
import { platformActorOf } from '../../platform/actor.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { publishStatus, publishVersion, retireVersion } from './service-catalog-publish.ts';

/** Mount at /api/v1/platform/catalog, beside the draft routes. */
export const catalogPublishRoutes = createRouter();

const money = { platform: 'platform:catalog', key: true, money: true } as const;
const read = { platform: 'platform:catalog', key: true } as const;
const scope = { scope: 'platform:catalog' } as const;

register(
  catalogPublishRoutes,
  'catalog',
  {
    method: 'post',
    auth: money,
    path: '/versions/{id}/publish',
    summary: 'Publish a draft and move the plans; send it again to resume a failed run',
    params: CatalogVersionParamSchema,
    body: PublishCatalogSchema,
    response: CatalogPublishStatusSchema,
    status: 202,
    codes: ['CATALOG_NOT_FOUND', 'CATALOG_INVALID', 'CATALOG_NOT_DRAFT', 'CATALOG_PUBLISH_RUNNING'],
  },
  async (c) =>
    c.json(
      await publishVersion(
        serviceContext(c),
        platformActorOf(c, scope),
        c.req.valid('param').id,
        c.req.valid('json'),
      ),
      202,
    ),
);

register(
  catalogPublishRoutes,
  'catalog',
  {
    method: 'post',
    auth: money,
    path: '/versions/{id}/retire',
    summary: 'Retire an older published version',
    params: CatalogVersionParamSchema,
    response: CatalogPublishStatusSchema,
    status: 202,
    codes: [
      'CATALOG_NOT_FOUND',
      'CATALOG_NOT_PUBLISHED',
      'CATALOG_CURRENT',
      'CATALOG_RETIRED',
      'CATALOG_PUBLISH_RUNNING',
    ],
  },
  async (c) =>
    c.json(
      await retireVersion(serviceContext(c), platformActorOf(c, scope), c.req.valid('param').id),
      202,
    ),
);

register(
  catalogPublishRoutes,
  'catalog',
  {
    method: 'get',
    auth: read,
    path: '/versions/{id}/publish-status',
    summary: 'Progress of the latest publish or retire of a version',
    params: CatalogVersionParamSchema,
    response: CatalogPublishStatusSchema,
    codes: ['CATALOG_RUN_NOT_FOUND'],
  },
  async (c) => c.json(await publishStatus(serviceContext(c), c.req.valid('param').id)),
);
