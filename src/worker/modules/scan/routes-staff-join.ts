import { ScanSessionSchema } from '../../../shared/contracts/scan-session.ts';
import {
  JoinStaffScanningSessionSchema,
  StaffAccessSchema,
} from '../../../shared/contracts/scan-staff-access.ts';
import { UnauthenticatedError } from '../../platform/errors.ts';
import { ipPrefix } from '../../platform/ip.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { clientIp } from '../../platform/rate-limit.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { pairedSession } from './pairing-session.ts';
import { setScannerCookie } from './routes-pair.ts';
import { staffAccess } from './staff-link-access.ts';
import { joinStaffScanningSession } from './staff-link-join.ts';

type Router = ReturnType<typeof createRouter>;

/** `GET /api/v1/scan/me/access`: any Polaris ID or email session may ask what it is linked to. It grants nothing. */
export const scanStaffAccessRoutes = createRouter();
register(
  scanStaffAccessRoutes,
  'scan',
  {
    method: 'get',
    path: '/me/access',
    summary: 'The organizations and open scanning sessions you are linked to as staff',
    auth: { human: true, signIn: 'oidc' },
    response: StaffAccessSchema,
  },
  async (c) => {
    const auth = c.var.auth;
    if (auth?.kind !== 'session') throw new UnauthenticatedError();
    c.header('cache-control', 'no-store');
    return c.json(await staffAccess(serviceContext(c), auth.userId));
  },
);

/**
 * `POST /join-staff` on the scanning-sessions router: a person linked to a staff row joins a session as
 * a scanning device, with no organization membership. Registered before the router's tenant-session guard.
 */
export function registerStaffJoin(router: Router): void {
  register(
    router,
    'scanners',
    {
      method: 'post',
      path: '/join-staff',
      summary: 'Join a scanning session as linked staff',
      auth: { human: true, signIn: 'oidc' },
      body: JoinStaffScanningSessionSchema,
      response: ScanSessionSchema,
    },
    async (c) => {
      const auth = c.var.auth;
      if (auth?.kind !== 'session') throw new UnauthenticatedError();
      const ctx = serviceContext(c);
      const joined = await joinStaffScanningSession(
        ctx,
        {
          userId: auth.userId,
          sessionId: auth.sessionId,
          amr: auth.amr,
          ip: ipPrefix(clientIp(c)),
        },
        c.req.valid('json'),
      );
      setScannerCookie(c, joined.token);
      c.header('cache-control', 'no-store');
      return c.json(await pairedSession(ctx, joined.scannerId, joined.csrfSecret, true));
    },
  );
}
