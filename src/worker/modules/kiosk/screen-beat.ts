import { isScreenRole } from '../../../shared/scan-roles.ts';
import { AppError } from '../../platform/errors.ts';
import { ipRatePrefix } from '../../platform/ip.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/guard.ts';
import { upsertKioskStatus } from './repo-status-write.ts';
import { kioskBeat } from './status-events.ts';

/**
 * A customer or monitor screen reports it is there (D07-05): the kiosk's status row and offline sweep cover it.
 * A screen has no screen name, battery or reader to report.
 */
export async function screenBeat(
  ctx: ServiceContext,
  actor: ScanActor,
  ip: string | undefined,
): Promise<void> {
  const scanner = actor.scanner;
  if (actor.principal !== 'scanner' || !scanner || !isScreenRole(scanner.deviceRole))
    throw new AppError('SCREEN_ONLY', 403, 'This is for a screen.');
  await upsertKioskStatus(ctx.env.DB, scanner, {
    screen: 'home',
    batteryPct: null,
    charging: null,
    camera: 'unknown',
    nfcReader: null,
    ipPrefix: ipRatePrefix(ip),
    at: ctx.clock.now(),
  });
  await kioskBeat(ctx, { scannerId: scanner.id, orgId: scanner.orgId, mode: scanner.mode });
}
