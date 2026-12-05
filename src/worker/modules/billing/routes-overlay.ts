import {
  AcceptedOverlaySchema,
  AcceptOverlaySchema,
  OverlayParamsSchema,
  OverlaySchema,
} from '../../../shared/contracts/billing-overlay.ts';
import { platformActorOf } from '../../platform/actor.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { assertKeyMayReadOrg, keyOrgNotFound } from '../../platform/repo-own-personal.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { requestActor } from '../audit/http.ts';
import { requireNotPersonal } from '../orgs/personal-guard.ts';
import { acceptOverlay, readOverlay } from './service-overlay.ts';

/** Contract terms are prices: the read carries the money flag too. */
const CODES = ['ORG_NOT_FOUND', 'OVERLAY_NOT_FOUND'] as const;

/** Mount at /api/v1/platform. */
export const platformOverlayRoutes = createRouter();

register(
  platformOverlayRoutes,
  'billing',
  {
    method: 'get',
    path: '/orgs/{id}/billing/overlay',
    summary: "Read an organization's Enterprise custom plan",
    params: OverlayParamsSchema,
    response: OverlaySchema,
    codes: [...CODES],
    auth: { platform: 'platform:catalog', key: true, money: true },
  },
  async (c) => {
    const { id } = c.req.valid('param');
    return c.json(await readOverlay(serviceContext(c), id));
  },
);

register(
  platformOverlayRoutes,
  'billing',
  {
    method: 'post',
    path: '/orgs/{id}/billing/overlay',
    summary:
      'Accept negotiated Enterprise terms: they replace the subscription, and the same terms again change nothing',
    params: OverlayParamsSchema,
    body: AcceptOverlaySchema,
    response: AcceptedOverlaySchema,
    codes: [
      ...CODES,
      'CATALOG_NOT_FOUND',
      'ADDON_NOT_FOUND',
      'OVERLAY_VALUE_INVALID',
      'OVERLAY_BELOW_FLOOR',
      'PLAN_ORG_KIND_MISMATCH',
      'BILLING_CHANGED',
    ],
    auth: { platform: 'platform:catalog', key: true, money: true },
  },
  async (c) => {
    const { id } = c.req.valid('param');
    await assertKeyMayReadOrg(serviceContext(c), c.var.auth, id, keyOrgNotFound);
    await requireNotPersonal(c.env.DB, id);
    const dto = await acceptOverlay(
      serviceContext(c),
      requestActor(c),
      platformActorOf(c, { scope: 'platform:catalog' }),
      id,
      c.req.valid('json'),
    );
    return c.json({ ...dto, projection: 'pending' as const });
  },
);
