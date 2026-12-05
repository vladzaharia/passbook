import type { ScanDeviceType } from '../../../shared/contracts/scan-device-type.ts';
import { typeView } from '../../../shared/scan-device-types.ts';
import { typeOf } from '../../../shared/scan-roles.ts';
import { entitlementsOf } from '../../platform/entitlements.ts';
import { ForbiddenError, UnauthenticatedError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './actor.ts';
import { scannerEpochsOf } from './repo-device.ts';
import { replacedBy } from './repo-device-type.ts';
import { observedScanningSession } from './scanning-workspace-observation.ts';

/**
 * `GET /scan/device/type`: the type this device is stored as, whatever it believes, so a switched device
 * learns it. The stored type, never the view: a lapsed Kiosk stays `kiosk` and `suspended` says why it is closed.
 */
export async function readDeviceType(
  ctx: ServiceContext,
  actor: ScanActor,
  csrfToken: string | null = null,
): Promise<ScanDeviceType> {
  const scanner = actor.scanner;
  if (actor.principal !== 'scanner' || actor.apiKeyId || !scanner) throw new ForbiddenError();
  const type = typeOf(scanner.deviceRole, observedScanningSession(actor)?.device.surface);
  if (!type)
    throw new UnauthenticatedError('Pair this scanner to continue.', 'SCANNER_UNAUTHENTICATED');
  const view = typeView(type, await entitlementsOf(ctx, scanner.orgId), scanner.mode);
  const replaced = await replacedBy(ctx.env.DB, scanner.id);
  return {
    ...(replaced ? { replaces: replaced } : {}),
    type,
    configEpoch: scannerEpochsOf(scanner).config,
    suspended: Boolean(view.suspended),
    deviceId: scanner.id,
    orgId: scanner.orgId,
    csrfToken,
  };
}
