import {
  KioskHostQuerySchema,
  KioskHostResultSchema,
} from '../../../shared/contracts/scan-hosts.ts';
import { isKioskRole } from '../../../shared/scan-roles.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { requireScanActor, scanActorOf } from '../scan/guard.ts';
import { pickHosts } from './hosts.ts';

/** /api/v1/scan/kiosk/hosts: the host picker of a Kiosk device. */
export const kioskHostRoutes = createRouter();
// The scan guard has no kiosk-only option: `help` lets kiosk, customer and monitor devices pass, and the
// handler narrows that to a kiosk.
kioskHostRoutes.use(
  '/kiosk/hosts',
  requireScanActor({ capability: 'passes:operate', staffOptional: true, help: true }),
);

register(
  kioskHostRoutes,
  'scan',
  {
    method: 'get',
    path: '/kiosk/hosts',
    summary: 'Find a host by name',
    query: KioskHostQuerySchema,
    response: KioskHostResultSchema,
  },
  async (c) => {
    const actor = scanActorOf(c);
    if (!isKioskRole(actor.scanner?.deviceRole))
      throw new ForbiddenError('Only a kiosk can look up hosts.', 'KIOSK_ONLY');
    c.header('cache-control', 'no-store');
    return c.json(
      await pickHosts(serviceContext(c), {
        orgId: actor.orgId,
        mode: actor.mode,
        q: c.req.valid('query').q,
      }),
    );
  },
);
