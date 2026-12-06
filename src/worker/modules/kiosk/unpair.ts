import { grant } from '../../platform/authority.ts';
import { exactlyOne } from '../../platform/authority-checks.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { scanActorChecks } from '../scan/authority-checks.ts';
import { cancelJobsOnDeviceChange, ringCancelledJobs } from '../scan/device-job-cancel.ts';
import type { ScanActor } from '../scan/guard.ts';
import { audited } from '../scan/repo-admin-grant.ts';
import { scannerEpochsOf } from '../scan/repo-device.ts';
import { addScannerRevoke } from '../scan/repo-scanner-state.ts';
import { addAdminDeviceRelease } from '../scan/repo-scanning-devices.ts';
import { checkPinOnly } from '../scan/staff-pin-only.ts';
import { requireMenuRole } from './staff-menu.ts';

const CODES = {
  config: 'SCAN_CONFIG_CHANGED',
  lineage: 'SCAN_DEVICE_CHANGED',
  staff: 'SCAN_STAFF_CHANGED',
} as const;

/**
 * Unpair from the staff menu: a fresh PIN of the person signed in (spent from the kiosk's own PIN
 * budget, as sign-in is), at or above the exit role. The device token is revoked with the reason
 * `unpaired`, so its next call is a 401 that says so. The row stays a kiosk for the admin to re-pair.
 */
export async function kioskUnpair(
  ctx: ServiceContext,
  actor: ScanActor,
  pin: string,
): Promise<{ unpaired: true }> {
  const { staffId, scannerId } = requireMenuRole(actor, 'kioskExitRole');
  const device = actor.scanner;
  if (!device) throw new AppError('STAFF_NOT_BOUND', 403, 'Sign in first.');
  await checkPinOnly(ctx, device, pin, staffId);
  const g = grant(ctx, {
    purpose: 'org_mode.scan.device.unpair',
    principal: {
      kind: 'scanner',
      scannerId,
      credentialEpoch: scannerEpochsOf(device).credential,
    },
    checks: [
      ...scanActorChecks(actor, { now: ctx.clock.now() }),
      exactlyOne('scanners', { id: scannerId, revoked_at: null }),
    ],
    target: scannerId,
    codes: CODES,
  });
  const cancelled = await cancelJobsOnDeviceChange(
    ctx,
    g,
    actor.orgId,
    actor.mode,
    [scannerId],
    'DEVICE_REVOKED',
  );
  addScannerRevoke(g, scannerId, ctx.clock.now(), 'unpaired');
  addAdminDeviceRelease(g, scannerId);
  g.add(
    audited(g, ctx, {
      orgId: actor.orgId,
      actorType: 'scanner',
      actorId: scannerId,
      action: 'scan.kiosk.unpair',
      targetType: 'scanner',
      targetId: scannerId,
      detail: { scannerId, staffId },
    }),
  );
  await g.commit();
  await ringCancelledJobs(ctx, cancelled);
  return { unpaired: true };
}
