import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { readBadgePolicy } from '../settings/badge-settings.ts';
import type { ScanActor } from './actor.ts';
import { checkLevel } from './badge-level.ts';
import type { Responder } from './help-claim.ts';

/**
 * A networked approval is held to the org's `approve` minimum (design §6). The responder's session holds
 * a staff PIN (no stored badge level), so a minimum above that is not met here: the approver gets
 * `APPROVAL_LEVEL` and the requester's device is told to use an in-person override. A passkey admin is
 * Top and always meets it. The policy is read uncached.
 */
export async function requireNetworkedLevel(
  ctx: ServiceContext,
  actor: ScanActor,
  who: Responder,
): Promise<boolean> {
  if (who.userId) return true;
  const { policy } = await readBadgePolicy(ctx, actor.orgId);
  if (!policy.enabled) return true;
  return checkLevel({ factor: 'staff-pin', pin: 'staff' }, 'networkedApprove', policy).ok;
}

export const levelRefusal = (): AppError =>
  new AppError('APPROVAL_LEVEL', 403, 'This needs a higher level. Use an in-person override.');
