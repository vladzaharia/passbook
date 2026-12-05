import type { ServiceContext } from '../../platform/service-context.ts';
import type { Pass } from '../passes/repo.ts';
import { mailBadgeNotice } from '../scan/staff-badge-notice.ts';
import { recordAppleEvents } from './events.ts';
import { badgeStaffOf, latestBadgeMove } from './repo-takeover.ts';

const NOTICE_COOLDOWN_MS = 3_600_000;

/**
 * A new Apple registration on a pass linked as a staff badge took it over: the registration's own batch already
 * dropped the other devices (`dropped`) and refuses them from coming back. This records it and tells the holder
 * and the org's admins, at most once an hour per pass. One device stops the pushes only: a dropped device can
 * still fetch the pass with the shared auth token. A notice failure is logged by the mailer and never undoes it.
 */
export async function takeOverBadgePass(
  ctx: ServiceContext,
  pass: Pick<Pass, 'id' | 'orgId' | 'mode' | 'serial' | 'credentialGeneration'>,
  dropped: readonly string[],
): Promise<void> {
  if (dropped.length === 0) return;
  const last = await latestBadgeMove(ctx.env.DB, pass.orgId, pass.id);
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
  if (last !== null && ctx.clock.now() - last < NOTICE_COOLDOWN_MS) return;
  await mailBadgeNotice(ctx, {
    orgId: pass.orgId,
    mode: pass.mode,
    kind: 'device_moved',
    staffName: staff?.staffName ?? 'A staff member',
    passIds: [pass.id],
  });
}
