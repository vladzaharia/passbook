import type { Context } from 'hono';
import { matchedRoutes } from 'hono/route';
import { KioskDeviceSettingsSchema } from '../../../shared/contracts/scan-kiosk.ts';
import { KIOSK_ALLOWED_ENDPOINTS } from '../../../shared/contracts/scan-kiosk-api.ts';
import type { ScannerAuth } from '../../platform/auth.ts';
import type { AppBindings } from '../../platform/context.ts';
import { reportDenied } from '../../platform/denied.ts';
import { ConflictError, ForbiddenError } from '../../platform/errors.ts';
import { ipAllowed } from '../../platform/ip-allow.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScannerRow } from './repo-device.ts';
import { pausedAtOf } from './repo-device-pause.ts';

const ALLOWED = new Set(KIOSK_ALLOWED_ENDPOINTS.map((e) => `${e.method} ${e.path}`));
/** What a paused kiosk refuses: it scans, looks up, takes a code, confirms, walks in or raises help. */
const WHEN_RUNNING = new Set([
  'POST /scan',
  'POST /scan/kiosk/lookup',
  'POST /scan/kiosk/code',
  'POST /scan/kiosk/confirm',
  'POST /scan/kiosk/walk-in',
  'POST /scan/help',
]);
/** Only these keep the signed-in person's role (K-D4); every other kiosk route answers as the guest device. */
const STAFF_ROUTE = /^\/scan\/(?:staff|kiosk\/staff)(?:\/|$)/;

/** The route as the allow-list spells it: no version prefix, `{id}` for a parameter. */
const patternOf = (c: Context<AppBindings>): string | null => {
  const route = matchedRoutes(c)
    .filter((r) => r.method === c.req.method)
    .at(-1);
  return route
    ? route.path.replace(/^\/api\/v\d+/, '').replace(/:([A-Za-z]+)(?:\{[^}]*\})?/g, '{$1}')
    : null;
};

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
): Promise<{ staffRoute: boolean }> {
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
    throw new ForbiddenError('This kiosk cannot be used from this network.', 'KIOSK_NETWORK');
  }
  const pattern = patternOf(c);
  const key = `${c.req.method} ${pattern}`;
  if (!pattern || !ALLOWED.has(key)) {
    report(c, auth);
    throw new ForbiddenError('A kiosk cannot do this.', 'KIOSK_NOT_ALLOWED');
  }
  if (WHEN_RUNNING.has(key) && (await pausedAtOf(ctx.env.DB, row.orgId, row.mode, row.id)) !== null)
    throw new ConflictError('This kiosk is paused. Ask staff.', 'KIOSK_PAUSED');
  return { staffRoute: STAFF_ROUTE.test(pattern) };
}
