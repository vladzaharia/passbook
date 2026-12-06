import { KIOSK_COPY } from '../../../shared/copy/scan-kiosk.ts';
import { grant } from '../../platform/authority.ts';
import { exactlyOne } from '../../platform/authority-checks.ts';
import { AppError, ForbiddenError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { scanActorChecks } from '../scan/authority-checks.ts';
import { cancelJobsOnDeviceChange, ringCancelledJobs } from '../scan/device-job-cancel.ts';
import type { ScanActor } from '../scan/guard.ts';
import { verifyOverridePin } from '../scan/override-pin.ts';
import { audited } from '../scan/repo-admin-grant.ts';
import { getBadgePin } from '../scan/repo-badge-pin.ts';
import { scannerEpochsOf } from '../scan/repo-device.ts';
import { addScannerRevoke } from '../scan/repo-scanner-state.ts';
import { addAdminDeviceRelease } from '../scan/repo-scanning-devices.ts';
import { ROLE_RANK } from '../scan/rules.ts';
import { requireMenuRole } from './staff-menu.ts';

const CODES = {
  config: 'SCAN_CONFIG_CHANGED',
  lineage: 'SCAN_DEVICE_CHANGED',
  staff: 'SCAN_STAFF_CHANGED',
} as const;

/**
 * Unpair from the staff menu: the fresh personal PIN of the Manager signed in (on the badge PIN counters), at or above the exit role and never below Manager. The device token is revoked with the reason
 * `unpaired`, so its next call is a 401 that says so. The row stays a kiosk for the admin to re-pair.
 */
export async function kioskUnpair(
  ctx: ServiceContext,
  actor: ScanActor,
  pin: string,
): Promise<{ unpaired: true }> {
  const { staffId, scannerId } = requireMenuRole(actor, 'kioskExitRole');
  if (!actor.staff || ROLE_RANK[actor.staff.role] < ROLE_RANK.manager)
    throw new ForbiddenError('A more senior person needs to do this.', 'KIOSK_NOT_ALLOWED');
  const device = actor.scanner;
  if (!device) throw new AppError('STAFF_NOT_BOUND', 403, 'Sign in first.');
  // No personal PIN is not a wrong PIN: refuse it without spending an attempt.
  if (!(await getBadgePin(ctx.env.DB, actor.orgId, staffId))?.hash)
    throw new AppError('BADGE_PIN_NOT_SET', 409, KIOSK_COPY.staff.setPinFirst);
  await verifyOverridePin(ctx, { orgId: actor.orgId, scannerId, staffId }, pin);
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
