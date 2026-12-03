import { type AssuranceLevel, meets } from '../../../shared/contracts/assurance.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { readBadgePolicy } from '../settings/badge-settings.ts';
import type { ScanActor } from './actor.ts';
import {
  type BadgeLevelPolicy,
  credentialLevel,
  minimumFor,
  type VerifiedCredential,
} from './badge-level.ts';
import type { Responder } from './help-claim.ts';

/** The credential of a responder who signed in with a PIN: the staff PIN. A badge binding carries its own level (`Responder.level`). */
export const responderCredential = (_who: Responder): VerifiedCredential => ({
  factor: 'staff-pin',
  pin: 'staff',
});

/** What the responder holds now: the binding level BL5 stored (badge sign-in, live step-up), else the staff PIN's. */
export const responderLevel = (who: Responder, policy: BadgeLevelPolicy): AssuranceLevel =>
  who.userId
    ? // A web session's stored `amr` never carries `phr`, so an admin responder is High, not Top (design D6).
      credentialLevel({ factor: 'polaris', pin: 'none', passkey: false }, policy)
    : (who.level ?? credentialLevel(responderCredential(who), policy));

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
 * is told to use an in-person override. An admin responder holds High: a web session carries no passkey. The policy is read
 * uncached.
 */
export async function requireNetworkedLevel(
  ctx: ServiceContext,
  actor: ScanActor,
  who: Responder,
): Promise<boolean> {
  const { policy } = await readBadgePolicy(ctx, actor.orgId);
  return meets(
    responderLevel(who, policy),
    minimumFor('networkedApprove', policy, sessionMinimum(actor)),
  );
}

export const levelRefusal = (): AppError =>
  new AppError('APPROVAL_LEVEL', 403, 'This needs a higher level. Use an in-person override.');
