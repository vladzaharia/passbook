import {
  LinkageCombineSchema,
  LinkageFindingSchema,
  LinkageListQuerySchema,
  LinkageListSchema,
  LinkageParamsSchema,
} from '../../../shared/contracts/billing-linkage.ts';
import { platformActorOf } from '../../platform/actor.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { combineFinding, dismissFinding, listLinkage } from './service-linkage.ts';

/** Mount at /api/v1/platform. Orgs that look like one customer: combine them on one bill or dismiss the flag. */
export const platformLinkageRoutes = createRouter();

const auth = { platform: 'platform:billing', key: true, money: true } as const;
const CODES = ['LINKAGE_NOT_FOUND', 'LINKAGE_ALREADY_DECIDED'];

register(
  platformLinkageRoutes,
  'billing',
  {
    method: 'get',
    path: '/billing/linkage',
    summary: 'List organizations that look like one customer',
    query: LinkageListQuerySchema,
    response: LinkageListSchema,
    codes: [],
    auth,
  },
  async (c) => {
    const { status } = c.req.valid('query');
    return c.json({ items: await listLinkage(serviceContext(c), status) });
  },
);

register(
  platformLinkageRoutes,
  'billing',
  {
    method: 'post',
    path: '/billing/linkage/{id}/combine',
    summary: 'Combine the finding’s organizations on one bill',
    params: LinkageParamsSchema,
    body: LinkageCombineSchema,
    response: LinkageFindingSchema,
    codes: [...CODES, 'LINKAGE_PAYER_NOT_IN_FINDING'],
    auth,
  },
  async (c) => {
    const { id } = c.req.valid('param');
    return c.json(
      await combineFinding(
        serviceContext(c),
        platformActorOf(c, { scope: 'platform:billing' }),
        id,
        c.req.valid('json'),
      ),
    );
  },
);

register(
  platformLinkageRoutes,
  'billing',
  {
    method: 'post',
    path: '/billing/linkage/{id}/dismiss',
    summary: 'Dismiss the finding: these organizations are separate customers',
    params: LinkageParamsSchema,
    response: LinkageFindingSchema,
    codes: [...CODES],
    auth,
  },
  async (c) => {
    const { id } = c.req.valid('param');
    return c.json(
      await dismissFinding(
        serviceContext(c),
        platformActorOf(c, { scope: 'platform:billing' }),
        id,
      ),
    );
  },
);
