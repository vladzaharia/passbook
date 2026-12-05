import type { Context } from 'hono';
import { matchedRoutes } from 'hono/route';
import { KioskDeviceSettingsSchema } from '../../../shared/contracts/scan-kiosk.ts';
import { KIOSK_ALLOWED_ENDPOINTS } from '../../../shared/contracts/scan-kiosk-api.ts';
import {
  isCustomerRole,
  isKioskRole,
  isMonitorRole,
  isStaffDeviceRole,
} from '../../../shared/scan-roles.ts';
import type { ScannerAuth } from '../../platform/auth.ts';
import type { AppBindings } from '../../platform/context.ts';
import { reportDenied } from '../../platform/denied.ts';
import { ConflictError, ForbiddenError } from '../../platform/errors.ts';
import { ipAllowed } from '../../platform/ip-allow.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { markNetworkRefusal } from '../kiosk/network-refusal.ts';
import type { ScanActor } from './actor.ts';
import { assertKioskTypeClaim } from './guard-type.ts';
import type { ScannerRow } from './repo-device.ts';
import { pausedAtOf } from './repo-device-pause.ts';

const ALLOWED = new Set(KIOSK_ALLOWED_ENDPOINTS.map((e) => `${e.method} ${e.path}`));
/** A device switched to Kiosk drains the queue it made as a Scanner here; `syncBatch` bars every read the switch window does not cover. */
const DRAIN = 'POST /scan/batch';
/** What a paused kiosk refuses, from the allow-list's own `paused` field. */
const WHEN_RUNNING = new Set(
  KIOSK_ALLOWED_ENDPOINTS.filter((e) => e.paused === 'refuse').map((e) => `${e.method} ${e.path}`),
);
/** Only these keep the signed-in person's role (K-D4); every other kiosk route answers as the guest device. */
const STAFF_ROUTE = /^\/scan\/(?:staff|kiosk\/staff)(?:\/|$)/;
/** Sign-in and sign-out are the staff routes that need nobody signed in. */
const SIGN_IN_OUT = new Set([
  'POST /scan/staff',
  'DELETE /scan/staff',
  'POST /scan/staff/badge',
  'POST /scan/staff/badge/pin',
]);

export interface KioskGate {
  /** The route answers as the guest device: no signed-in role, and no activity for the binding. */
  guestOnly: boolean;
  /** A staff route other than sign-in and sign-out: it needs a signed-in person. */
  staffOnly: boolean;
}

/** Every same-method pattern the router matched, as the allow-list spells it: no version prefix, `{id}` for a parameter. */
export const patternsOf = (c: Context<AppBindings>): string[] =>
  matchedRoutes(c)
    .filter((r) => r.method === c.req.method)
    .map((r) => r.path.replace(/^\/api\/v\d+/, '').replace(/:([A-Za-z]+)(?:\{[^}]*\})?/g, '{$1}'));

/** Whether the router would run only allowed handlers: it runs the first match, so each one counts. */
export const routeAllowed = (method: string, patterns: readonly string[]): boolean =>
  patterns.length > 0 &&
  patterns.every((p) => ALLOWED.has(`${method} ${p}`) || `${method} ${p}` === DRAIN);

/** Sets the role of a kiosk request: only a signed-in person has one, and only on a staff route. */
export function kioskRole(actor: ScanActor, gate: KioskGate): void {
  if (actor.terminal) return;
  if (gate.guestOnly) actor.staff = null;
  actor.role = actor.staff?.role ?? null;
  if (gate.staffOnly && !actor.staff)
    throw new ForbiddenError('Sign in to scan.', 'STAFF_REQUIRED');
}

const report = (c: Context<AppBindings>, auth: ScannerAuth) => reportDenied(c, 'FORBIDDEN', auth);

/**
 * Every request from a kiosk (K-D2, K-D4), before its role or any route runs: the network lock, the
 * allow-list (default deny, by the router's matched pattern), then the pause. Returns whether the
 * route may see a signed-in person's role: only the staff routes do.
 */
export async function kioskGate(
  c: Context<AppBindings>,
  ctx: ServiceContext,
  auth: ScannerAuth,
  row: ScannerRow,
  /** A cache hit's `paused_at`, read in its one revalidation statement; undefined reads it here. */
  pausedAt?: number | null,
): Promise<KioskGate> {
  const stored = (() => {
    try {
      return (JSON.parse(row.settings) as { kiosk?: unknown }).kiosk;
    } catch {
      return undefined;
    }
  })();
  const kiosk = KioskDeviceSettingsSchema.safeParse(stored);
  if (!kiosk.success) {
    ctx.log.error('scan.kiosk.settings_invalid', {
      code: 'KIOSK_SETTINGS_INVALID',
      orgId: row.orgId,
    });
    report(c, auth);
    throw new ForbiddenError('This kiosk is not set up.', 'KIOSK_NOT_ALLOWED');
  }
  const { cidrs } = kiosk.data.network;
  if (cidrs.length > 0 && !ipAllowed(c.req.header('cf-connecting-ip'), cidrs)) {
    ctx.log.warn('scan.kiosk.network_denied', {
      code: 'KIOSK_NETWORK',
      orgId: row.orgId,
      scannerId: row.id,
    });
    report(c, auth);
    throw markNetworkRefusal(
      new ForbiddenError('This kiosk cannot be used from this network.', 'KIOSK_NETWORK'),
      { scannerId: row.id, orgId: row.orgId, mode: row.mode },
    );
  }
  // After the network lock, before the allow-list: a switched device still learns of the switch, an off-network one is refused as such.
  assertKioskTypeClaim(c);
  // The router runs the first matching handler: every one of them must be allowed, not only the last.
  const patterns = patternsOf(c);
  const pattern = patterns[0];
  const key = `${c.req.method} ${pattern}`;
  if (!pattern || !routeAllowed(c.req.method, patterns)) {
    report(c, auth);
    throw new ForbiddenError('A kiosk cannot do this.', 'KIOSK_NOT_ALLOWED');
  }
  const paused =
    WHEN_RUNNING.has(key) || key === DRAIN
      ? pausedAt === undefined
        ? await pausedAtOf(ctx.env.DB, row.orgId, row.mode, row.id)
        : pausedAt
      : null;
  if (paused !== null) throw new ConflictError('This kiosk is paused. Ask staff.', 'KIOSK_PAUSED');
  const staffRoute = STAFF_ROUTE.test(pattern);
  return { guestOnly: !staffRoute, staffOnly: staffRoute && !SIGN_IN_OUT.has(key) };
}

/** A screen (customer, monitor) passes only the routes that allow it; a kiosk is gated by `kioskGate`. */
export function assertDeviceRole(
  c: Context<AppBindings>,
  auth: ScannerAuth,
  options: { screens?: boolean; help?: boolean },
): void {
  const screensMayPass =
    !!(options.screens || options.help) &&
    (isMonitorRole(auth.deviceRole) || isCustomerRole(auth.deviceRole));
  if (!isStaffDeviceRole(auth.deviceRole) && !isKioskRole(auth.deviceRole) && !screensMayPass) {
    reportDenied(c, 'FORBIDDEN', auth);
    throw new ForbiddenError('This device is a screen.', 'SCREEN_ONLY');
  }
}
