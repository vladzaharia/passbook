import type { OpenAPIHono } from '@hono/zod-openapi';
import { routePath } from 'hono/route';
import type { AppBindings } from '../../platform/context.ts';
import { requireScanActor } from './guard.ts';
import { tillKeyAccess } from './routes-key-access.ts';

/** Which capability guards each device route, by method. */
export function mountScanGuards(router: OpenAPIHono<AppBindings>): void {
  const readActor = requireScanActor({ capability: 'scanning:read' });
  const operateActor = requireScanActor({ capability: 'passes:operate' });
  const manageActor = requireScanActor({ capability: 'scanning:manage' });
  const readSessionActor = requireScanActor({
    capability: 'scanning:read',
    staffOptional: true,
    screens: true,
  });
  const manageSessionActor = requireScanActor({
    capability: 'scanning:manage',
    staffOptional: true,
    screens: true,
  });

  router.use('/session', (c, next) =>
    (c.req.method === 'GET' ? readSessionActor : manageSessionActor)(c, next),
  );
  router.use('/branding/logo', readSessionActor);
  router.use(
    '/device',
    requireScanActor({ capability: 'scanning:manage', staffOptional: true, screens: true }),
  );
  router.use(
    '/device/type',
    requireScanActor({
      capability: 'scanning:read',
      staffOptional: true,
      screens: true,
      keepIdle: true,
    }),
  );
  router.use('/session/open-now', operateActor);
  // Sample passes and their images: a staff device's own sheet; screens and kiosks stay refused.
  router.use('/accepted-passes', readActor);
  router.use(
    '/accepted-passes/:templateId/assets/:name',
    requireScanActor({ capability: 'scanning:read', rateNamespace: 'image' }),
  );
  router.use('/staff', requireScanActor({ capability: 'scanning:manage', staffOptional: true }));
  router.use(
    '/staff/pin',
    requireScanActor({ capability: 'scanning:manage', staffOptional: true }),
  );
  for (const path of ['/staff/badge', '/staff/badge/pin', '/staff/step-up'])
    router.use(path, requireScanActor({ capability: 'scanning:manage', staffOptional: true }));
  router.use(
    '/staff/extend',
    requireScanActor({ capability: 'scanning:manage', staffOptional: true }),
  );
  // The action's claim grant re-checks the scanner and org in SQL, so a cached guard reads nothing first.
  const actionActor = requireScanActor({ capability: 'passes:operate', grant: true });
  router.use('/presentations', operateActor);
  router.use('/presentations/*', operateActor);
  router.use('/unit-allocations', operateActor);
  router.use('/unit-allocations/close', operateActor);
  router.use('/parties', operateActor);
  router.use('/parties/review', operateActor);
  router.use('/parties/included', operateActor);
  router.use('/parties/included/visit', operateActor);
  const customerCheck = requireScanActor({ capability: 'passes:operate', staffOptional: true });
  router.use('/profile-checks', customerCheck);
  router.use('/profile-desk/*', operateActor);
  router.use('/profile-checks/:id/customer', customerCheck);
  router.use('/profile-checks/:id/referral', operateActor);
  router.use('/profile-referrals/*', operateActor);
  router.use('/profile-checks/:id/view', operateActor);
  router.use('/profile-checks/:id/outcome', operateActor);
  router.use('/actions', (c, next) =>
    (c.req.method === 'POST' ? actionActor : manageActor)(c, next),
  );
  // A draft is the desk's own, like the actions it previews.
  const draftActor = requireScanActor({ capability: 'passes:operate', rateNamespace: 'draft' });
  router.use('/draft', draftActor);
  // Photos Who's in lists.
  const photoActor = requireScanActor({ capability: 'scanning:read' });
  for (const path of ['/summary', '/stats', '/activity', '/devices'])
    router.use(path, (c, next) => (c.req.method === 'GET' ? readActor : manageActor)(c, next));
  // History and notes are for a scan device or a console that reads scans: a monitor screen has none.
  const personRead = /\/passes\/[^/]+\/(?:history|notes)$/;
  router.use('/passes/*', (c, next) =>
    (c.req.method === 'GET'
      ? personRead.test(c.req.path)
        ? readActor
        : photoActor
      : (c.req.method === 'POST' && /\/(?:photo|notes)$/.test(c.req.path)) ||
          (['PATCH', 'DELETE'].includes(c.req.method) && /\/notes\/[^/]+$/.test(c.req.path))
        ? operateActor
        : manageActor)(c, next),
  );
  router.use('/notes/sync', operateActor);
  for (const path of ['/resolve', '/lookup', '/identify'])
    router.use(path, (c, next) => (c.req.method === 'POST' ? readActor : manageActor)(c, next));
  // Hono's /scans/* also matches /scans itself, so choose exactly one guard here.
  router.use('/scans/*', (c, next) => {
    const suffix = c.req.path.slice(routePath(c).length - 2);
    if (c.req.method === 'GET' && suffix === '') return readActor(c, next);
    if (c.req.method === 'POST' && /^\/[^/]+\/undo$/.test(suffix)) return operateActor(c, next);
    return manageActor(c, next);
  });
  for (const path of ['/resolve', '/identify', '/actions', '/sign-out', '/scans/:scanId/undo'])
    router.use(path, tillKeyAccess);
}
