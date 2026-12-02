import type { OpenAPIHono } from '@hono/zod-openapi';
import { z } from 'zod';
import { CursorQuerySchema } from '../../../shared/contracts/common.ts';
import { ScanStaffExtendSchema } from '../../../shared/contracts/scan-help.ts';
import { KioskStaffSessionSchema } from '../../../shared/contracts/scan-kiosk.ts';
import {
  type ScanSession,
  ScanSessionSchema,
  ScanStaffNewPinSchema,
  ScanStaffSearchSchema,
  ScanStaffSignInSchema,
} from '../../../shared/contracts/scan-session.ts';
import { isKioskRole } from '../../../shared/scan-roles.ts';
import type { AuthContext } from '../../platform/auth.ts';
import type { AppBindings } from '../../platform/context.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { kioskStaffSession } from '../kiosk/staff-session-view.ts';
import { scanActorOf } from './guard.ts';
import { extendStaff } from './staff-extend.ts';
import { setOwnPin } from './staff-self-pin.ts';
import { searchStaff, signInStaff, signOutStaff } from './staff-session.ts';

/** A kiosk's answer is its own projection (`KioskStaffSessionSchema`); every other device gets the session. */
const ScanSessionOrKioskSchema = z.union([ScanSessionSchema, KioskStaffSessionSchema]);
const RosterQuery = z.object({ q: z.string().trim().min(1).max(80) });

export function registerScanStaffRoutes(scanRoutes: OpenAPIHono<AppBindings>): void {
  register(
    scanRoutes,
    'scan',
    {
      method: 'get',
      path: '/staff',
      summary: 'Search the staff roster of this scanner',
      query: RosterQuery.extend(CursorQuerySchema.shape),
      response: ScanStaffSearchSchema,
    },
    async (c) =>
      c.json(await searchStaff(serviceContext(c), scanActorOf(c), c.req.valid('query').q)),
  );

  // A cookie-paired browser reads its CSRF secret back from the session it just changed.
  const withCsrf = (auth: AuthContext | undefined, session: ScanSession) => {
    if (auth?.kind === 'scanner' && auth.transport === 'cookie')
      session.csrfToken = auth.csrfSecret;
    return session;
  };

  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/staff',
      summary: 'Sign in staff on this scanner',
      body: ScanStaffSignInSchema,
      response: ScanSessionOrKioskSchema,
    },
    async (c) => {
      const ctx = serviceContext(c);
      const actor = scanActorOf(c);
      const session = await signInStaff(ctx, actor, c.req.valid('json'));
      // A kiosk is told who is in and when it ends, never the roster or the workspace.
      if (isKioskRole(actor.scanner?.deviceRole))
        return c.json(await kioskStaffSession(ctx, actor));
      return c.json(withCsrf(c.var.auth, session));
    },
  );

  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/staff/pin',
      summary: 'Get a new PIN while a reset is required',
      response: ScanStaffNewPinSchema,
    },
    async (c) => {
      const done = await setOwnPin(serviceContext(c), scanActorOf(c));
      c.header('cache-control', 'no-store');
      return c.json({ pin: done.pin, session: withCsrf(c.var.auth, done.session) });
    },
  );

  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/staff/extend',
      summary: 'Extend this shift by an hour',
      body: ScanStaffExtendSchema,
      response: ScanSessionSchema,
    },
    async (c) =>
      c.json(
        withCsrf(
          c.var.auth,
          await extendStaff(serviceContext(c), scanActorOf(c), c.req.valid('json').pin),
        ),
      ),
  );

  register(
    scanRoutes,
    'scan',
    {
      method: 'delete',
      path: '/staff',
      summary: 'Sign out staff on this scanner',
      response: ScanSessionOrKioskSchema,
    },
    async (c) => {
      const ctx = serviceContext(c);
      const actor = scanActorOf(c);
      const session = await signOutStaff(ctx, actor);
      if (isKioskRole(actor.scanner?.deviceRole))
        return c.json(await kioskStaffSession(ctx, actor));
      return c.json(withCsrf(c.var.auth, session));
    },
  );
}
