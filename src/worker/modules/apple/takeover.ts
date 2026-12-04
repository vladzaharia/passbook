import type { ServiceContext } from '../../platform/service-context.ts';
import type { Pass } from '../passes/repo.ts';
import { mailBadgeNotice } from '../scan/staff-badge-notice.ts';
import { recordAppleEvents } from './events.ts';
import { badgeStaffOf, dropOtherBadgeDevices } from './repo-takeover.ts';

/**
 * A new Apple registration on a pass linked as a staff badge takes it over: the other devices stop
 * refreshing (their registrations go), and the holder and the org's admins are told. Runs after the new
 * registration committed; a notice failure is logged by the mailer and never undoes the takeover.
 */
export async function takeOverBadgePass(
  ctx: ServiceContext,
  pass: Pick<Pass, 'id' | 'orgId' | 'mode' | 'serial' | 'credentialGeneration'>,
  deviceId: string,
): Promise<void> {
  const dropped = await dropOtherBadgeDevices(ctx.env.DB, pass.id, deviceId);
  if (dropped.length === 0) return;
  const staff = await badgeStaffOf(ctx.env.DB, pass.id);
  ctx.log.info('apple.badge_takeover', {
    orgId: pass.orgId,
    passId: pass.id,
    devices: dropped.length,
  });
  await recordAppleEvents(
    ctx,
    dropped.map((device) => ({
      orgId: pass.orgId,
      passId: pass.id,
      mode: pass.mode,
      serial: pass.serial,
      credentialGeneration: pass.credentialGeneration,
      kind: 'device.unregistered' as const,
      device,
      data: { reason: 'badge_takeover' },
    })),
  );
  await mailBadgeNotice(ctx, {
    orgId: pass.orgId,
    mode: pass.mode,
    kind: 'device_moved',
    staffName: staff?.staffName ?? 'A staff member',
    passIds: [pass.id],
  });
}
