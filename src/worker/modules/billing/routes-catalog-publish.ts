import { CatalogVersionParamSchema } from '../../../shared/contracts/catalog.ts';
import {
  CatalogImpactSchema,
  CatalogPublishHoldSchema,
  CatalogPublishStatusSchema,
  PublishCatalogSchema,
  PublishResultSchema,
} from '../../../shared/contracts/catalog-publish.ts';
import { platformActorOf } from '../../platform/actor.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { cancelHold, holdStatus, impactOf } from './catalog-hold.ts';
import { publishStatus, publishVersion, retireVersion } from './service-catalog-publish.ts';

/** Mount at /api/v1/platform/catalog, beside the draft routes. */
export const catalogPublishRoutes = createRouter();

/** Publish and cancel are a person's call: no key, and a recent sign-in. */
const money = { platform: 'platform:catalog', money: true } as const;
const read = { platform: 'platform:catalog', key: true } as const;
/** The console's own reads: no key. */
const session = { platform: 'platform:catalog' } as const;
const scope = { scope: 'platform:catalog' } as const;

register(
  catalogPublishRoutes,
  'catalog',
  {
    method: 'post',
    auth: money,
    path: '/versions/{id}/publish',
    summary:
      'Publish a draft and move the plans, or hold it 24 h when it turns a gate on or up; send it again to resume a failed run',
    params: CatalogVersionParamSchema,
    body: PublishCatalogSchema,
    response: PublishResultSchema,
    status: 202,
    codes: [
      'CATALOG_NOT_FOUND',
      'CATALOG_INVALID',
      'CATALOG_NOT_DRAFT',
      'CATALOG_PUBLISH_RUNNING',
      'CATALOG_PUBLISH_HELD',
    ],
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

register(
  catalogPublishRoutes,
  'catalog',
  {
    method: 'post',
    auth: money,
    path: '/versions/{id}/publish/cancel',
    summary: 'Cancel a held publish; the version stays a draft',
    params: CatalogVersionParamSchema,
    response: CatalogPublishHoldSchema,
    codes: ['CATALOG_HOLD_NOT_FOUND'],
  },
  async (c) =>
    c.json(await cancelHold(serviceContext(c), platformActorOf(c, scope), c.req.valid('param').id)),
);

register(
  catalogPublishRoutes,
  'catalog',
  {
    method: 'get',
    auth: session,
    path: '/versions/{id}/publish-hold',
    summary: 'The newest publish hold of a version',
    params: CatalogVersionParamSchema,
    response: CatalogPublishHoldSchema,
    codes: ['CATALOG_HOLD_NOT_FOUND'],
  },
  async (c) => c.json(await holdStatus(serviceContext(c), c.req.valid('param').id)),
);

register(
  catalogPublishRoutes,
  'catalog',
  {
    method: 'get',
    auth: session,
    path: '/versions/{id}/impact',
    summary: 'Per plan and gate, what publishing the version turns on, up, down or off',
    params: CatalogVersionParamSchema,
    response: CatalogImpactSchema,
    codes: ['CATALOG_NOT_FOUND'],
  },
  async (c) => c.json(await impactOf(serviceContext(c), c.req.valid('param').id)),
);
