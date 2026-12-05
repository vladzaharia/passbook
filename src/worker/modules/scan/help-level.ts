import { type AssuranceLevel, meets } from '../../../shared/contracts/assurance.ts';
import type { ScanHelpResolve } from '../../../shared/contracts/scan-help.ts';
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
import { getScanner } from './repo-device.ts';
import { bindingLevel } from './staff-binding.ts';
import { stepUp } from './staff-step-up.ts';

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

/** The result of holding a responder to the networked `approve` minimum. */
export interface NetworkedLevel {
  ok: boolean;
  have: AssuranceLevel;
  required: AssuranceLevel;
  /** A step-up can reach `required`: a badge binding, and a minimum a step-up (High) can meet. */
  canStepUp: boolean;
}

/**
 * A networked approval is held to the org's `approve` minimum (design section 6), also with badges off
 * (the staff PIN then scores High). Below it the approver gets `APPROVAL_LEVEL`, with a step-up offered to a
 * badge binding, or can say `come_here`. An admin responder holds High: a web session carries no passkey.
 * The policy is read uncached.
 */
export async function requireNetworkedLevel(
  ctx: ServiceContext,
  actor: ScanActor,
  who: Responder,
): Promise<NetworkedLevel> {
  const { policy } = await readBadgePolicy(ctx, actor.orgId);
  const required = minimumFor('networkedApprove', policy, sessionMinimum(actor));
  const have = responderLevel(who, policy);
  const badge = !who.userId && actor.scanner?.staffVia === 'badge';
  return { ok: meets(have, required), have, required, canStepUp: badge && meets('high', required) };
}

export const levelRefusal = (l: NetworkedLevel): AppError =>
  new AppError('APPROVAL_LEVEL', 403, 'This needs a higher level. Step up, or go to the device.', {
    required: l.required,
    have: l.have,
    stepUp: l.canStepUp,
  });

/**
 * The level this approval is decided at. Below the minimum, a badge binding that sent a `stepUp` gets
 * one inline attempt (a wrong PIN counts against the PIN limiter); otherwise the refusal says what is
 * needed and whether a step-up reaches it.
 */
export async function approvalLevel(
  ctx: ServiceContext,
  actor: ScanActor,
  who: Responder,
  step: ScanHelpResolve['stepUp'],
): Promise<NetworkedLevel> {
  const level = await requireNetworkedLevel(ctx, actor, who);
  if (level.ok) return level;
  if (!step || !level.canStepUp || !actor.scanner) throw levelRefusal(level);
  const result = await stepUp(ctx, actor, step);
  if (result.kind !== 'session') throw levelRefusal(level);
  const scanner = await getScanner(ctx.env.DB, actor.scanner.id);
  const have = (scanner && bindingLevel(scanner, ctx.clock.now())) ?? level.have;
  const after = { ...level, have, ok: meets(have, level.required) };
  if (!after.ok) throw levelRefusal(after);
  return after;
}
