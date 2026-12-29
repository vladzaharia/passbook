import type { OpenAPIHono } from '@hono/zod-openapi';
import {
  BadgePinSchema,
  BadgeSignInSchema,
  StaffStepUpSchema,
} from '../../../shared/contracts/scan-badges.ts';
import { ScanSessionOrKioskSchema } from '../../../shared/contracts/scan-kiosk-views.ts';
import { type ScanSession, ScanSessionSchema } from '../../../shared/contracts/scan-session.ts';
import { isKioskRole } from '../../../shared/scan-roles.ts';
import type { AuthContext } from '../../platform/auth.ts';
import type { AppBindings } from '../../platform/context.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { kioskStaffSession } from '../kiosk/staff-session-view.ts';
import { scanActorOf } from './guard.ts';
import { signInWithBadgePin } from './staff-badge-pin-sign-in.ts';
import { signInWithBadge } from './staff-badge-sign-in.ts';
import { stepUp } from './staff-step-up.ts';

/** A cookie-paired browser reads its CSRF secret back from the session it just changed. */
const withCsrf = (auth: AuthContext | undefined, session: ScanSession) => {
  if (auth?.kind === 'scanner' && auth.transport === 'cookie') session.csrfToken = auth.csrfSecret;
  return session;
};

export function registerScanStaffBadgeRoutes(scanRoutes: OpenAPIHono<AppBindings>): void {
  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/staff/badge',
      summary: 'Sign in staff with a badge read',
      body: BadgeSignInSchema,
      response: ScanSessionOrKioskSchema,
      codes: [
        'BADGE_PIN_REQUIRED',
        'BADGE_NOT_ACCEPTED',
        'SIGN_IN_ROLE_NOT_ALLOWED',
        'SIGN_IN_NOT_THIS_DEVICE',
        'STAFF_SIGN_IN_DISABLED',
        'KIOSK_STAFF_SIGN_IN_OFF',
        'KIOSK_PIN_LOCKED',
        'RATE_LIMITED',
      ],
    },
    async (c) => {
      const ctx = serviceContext(c);
      const actor = scanActorOf(c);
      const body = c.req.valid('json');
      const done = await signInWithBadge(ctx, actor, body.read, body.requirePersonalPin === true);
      c.header('cache-control', 'no-store');
      if (done.kind === 'pin') return c.json(done.body, 401) as never;
      // A kiosk is told who is in and when it ends, never the session or the workspace.
      if (isKioskRole(actor.scanner?.deviceRole))
        return c.json(await kioskStaffSession(ctx, actor));
      return c.json(withCsrf(c.var.auth, done.session));
    },
  );

  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/staff/badge/pin',
      summary: 'Finish a BadgeIn sign-in with the personal PIN',
      body: BadgePinSchema,
      response: ScanSessionOrKioskSchema,
      codes: [
        'BADGE_CHALLENGE_INVALID',
        'BADGE_NOT_ACCEPTED',
        'SIGN_IN_ROLE_NOT_ALLOWED',
        'SIGN_IN_NOT_THIS_DEVICE',
        'STAFF_SIGN_IN_DISABLED',
        'KIOSK_STAFF_SIGN_IN_OFF',
        'KIOSK_PIN_LOCKED',
        'PIN_INVALID',
        'PIN_LOCKED',
      ],
    },
    async (c) => {
      const ctx = serviceContext(c);
      const actor = scanActorOf(c);
      const session = await signInWithBadgePin(ctx, actor, c.req.valid('json'));
      c.header('cache-control', 'no-store');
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
      path: '/staff/step-up',
      summary: 'Raise this device sign-in with the personal PIN or a badge read',
      body: StaffStepUpSchema,
      response: ScanSessionSchema,
      codes: [
        'BADGE_PIN_REQUIRED',
        'BADGE_NOT_ACCEPTED',
        'BADGE_CHALLENGE_INVALID',
        'LEVEL_TOO_LOW',
        'PIN_INVALID',
        'PIN_LOCKED',
        'STAFF_NOT_BOUND',
      ],
    },
    async (c) => {
      const done = await stepUp(serviceContext(c), scanActorOf(c), c.req.valid('json'));
      c.header('cache-control', 'no-store');
      if (done.kind === 'pin') return c.json(done.body, 401) as never;
      return c.json(withCsrf(c.var.auth, done.session));
    },
  );
}
