import {
  KioskHostQuerySchema,
  KioskHostResultSchema,
} from '../../../shared/contracts/scan-hosts.ts';
import { featureNotIncluded } from '../../../shared/copy/entitlements.ts';
import { isKioskRole } from '../../../shared/scan-roles.ts';
import { FeatureNotIncludedError, ForbiddenError } from '../../platform/errors.ts';
import { entitledIn } from '../../platform/feature-guard.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { requireScanActor, scanActorOf } from '../scan/guard.ts';
import { countKioskLookup } from './device-lock.ts';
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
      throw new ForbiddenError('Only a Lobby can look up hosts.', 'KIOSK_ONLY');
    const ctx = serviceContext(c);
    // The device guard cannot carry a feature rule, so the kiosk's plan is checked here on every lookup.
    if (!(await entitledIn(ctx, actor.orgId, 'scanning.selfCheckIn', actor.mode)))
      throw new FeatureNotIncludedError(
        'scanning.selfCheckIn',
        featureNotIncluded('scanning.selfCheckIn'),
      );
    // A picker call counts against the device's 60 lookups in 10 minutes, as Find me does.
    await countKioskLookup(ctx, actor);
    c.header('cache-control', 'no-store');
    return c.json(
      await pickHosts(ctx, {
        orgId: actor.orgId,
        mode: actor.mode,
        q: c.req.valid('query').q,
      }),
    );
  },
);
