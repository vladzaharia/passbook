import type { AssuranceLevel } from '../../../shared/contracts/assurance.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { readBadgePolicy } from '../settings/badge-settings.ts';
import type { ScanActor } from './actor.ts';
import { checkLevel, type VerifiedCredential } from './badge-level.ts';
import type { Responder } from './help-claim.ts';

/**
 * The credential a networked responder holds. Today every non-passkey responder is held to the staff PIN
 * (their session stores no binding level). This is the one seam: when badge sign-in stores a binding
 * level (BL5, `staff-binding.ts`), return that for a badge binding here and nowhere else.
 */
export function responderCredential(_who: Responder): VerifiedCredential {
  return { factor: 'staff-pin', pin: 'staff' };
}

/**
 * The session's own minimum (D8, max(org, session)). No session setup stores one yet, so none applies;
 * the override and networked paths all read it through here.
 */
export function sessionMinimum(_actor: Pick<ScanActor, 'orgId'>): AssuranceLevel | undefined {
  return undefined;
}

/**
 * A networked approval is held to the org's `approve` minimum (design section 6), also with badges off
 * (the staff PIN then scores High). Below it the approver gets `APPROVAL_LEVEL` and the requester's device
 * is told to use an in-person override. A passkey admin is Top and always meets it. The policy is read
 * uncached.
 */
export async function requireNetworkedLevel(
  ctx: ServiceContext,
  actor: ScanActor,
  who: Responder,
): Promise<boolean> {
  if (who.userId) return true;
  const { policy } = await readBadgePolicy(ctx, actor.orgId);
  return checkLevel(responderCredential(who), 'networkedApprove', policy, sessionMinimum(actor)).ok;
}

export const levelRefusal = (): AppError =>
  new AppError('APPROVAL_LEVEL', 403, 'This needs a higher level. Use an in-person override.');
