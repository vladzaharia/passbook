import { meets } from '../../../shared/contracts/assurance.ts';
import { ProfileSharingPolicySchema } from '../../../shared/contracts/profile-sharing.ts';
import { ConflictError, ForbiddenError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { profileNoticeDigest } from '../people/decision.ts';
import { prepareProfileOutputs } from '../people/profile-outputs.ts';
import { profileEnabledForScanner } from '../people/profile-rollout.ts';
import type { DecisionRequest } from '../people/repo-decision-read.ts';
import { kioskResetOriginCheck, kioskResetOriginOf } from '../people/repo-kiosk-reset-origin.ts';
import { stopCaseOf } from '../people/repo-profile-stop.ts';
import type { ScanActor } from './actor.ts';
import { mayIdentify } from './identify-scope.ts';
import { presentationChecks, reservationOf } from './presentation-proof.ts';
import { profileActorDigest, requireProfileScanner } from './profile-checks.ts';
import { reviewOf } from './repo-profile-checks.ts';
import { resetCheck, resetFields, resetReview } from './repo-profile-reset.ts';
import { resetTargetCheck, resetTargetOf } from './repo-profile-reset-target.ts';
import { scanEpochsOf } from './scan-epochs.ts';

const changed = () => new ConflictError('Check this presentation again.', 'PROFILE_VIEW_CHANGED');
export function requireResetStaff(actor: ScanActor) {
  const device = requireProfileScanner(actor);
  const staff = scanEpochsOf(actor)?.staff;
  if (
    actor.mode !== 'test' ||
    actor.principal !== 'scanner' ||
    !staff ||
    staff.oneAct ||
    !actor.staff ||
    staff.id !== actor.staff.id ||
    actor.staff.pinResetRequired ||
    !mayIdentify(actor) ||
    (actor.staff.level && !meets(actor.staff.level, 'medium')) ||
    !['manager', 'desk'].includes(actor.staff.role) ||
    !['manager', 'desk'].includes(actor.role ?? '')
  )
    throw new ForbiddenError();
  return { device, staff };
}
export async function prepareResetReview(ctx: ServiceContext, actor: ScanActor, id: string) {
  if (!profileEnabledForScanner(ctx, 'views', actor)) throw changed();
  const { device, staff } = requireResetStaff(actor);
  const now = ctx.clock.now();
  const reset = await resetReview(ctx.env.DB, actor, id);
  const target = reset ? await resetTargetOf(ctx.env.DB, actor, id, now) : null;
  if (
    reset?.state !== 'approved' ||
    reset.expiresAt <= now ||
    (!target &&
      (reset.scannerId !== device.scannerId ||
        reset.sessionId !== device.sessionId ||
        reset.staffId !== staff.id))
  )
    throw changed();
  const actorDigest = await profileActorDigest(actor);
  const targetProof = target ? await reservationOf(ctx, actor, target.operationKey) : null;
  const origin = target
    ? await kioskResetOriginOf(ctx.env.DB, actor.orgId, actor.mode, id, now)
    : null;
  if (
    target &&
    (!origin ||
      !targetProof ||
      targetProof.state !== 'reserved' ||
      targetProof.id !== target.presentationId ||
      targetProof.passId !== reset.passId ||
      target.actorDigest !== actorDigest ||
      target.staffAuthEpoch !== staff.auth ||
      targetProof.expiresAt <= now)
  )
    throw changed();
  const row = await reviewOf(ctx.env.DB, actor, reset.passId);
  if (
    !row ||
    row.requestId !== reset.requestId ||
    (row.suppressed !== 1 && !target) ||
    row.requestRevision <= 0 ||
    row.profileRevision !== reset.profileRevision ||
    row.recoveryEpoch !== reset.recoveryEpoch ||
    row.userAccessRevision !== reset.accessRevision
  )
    throw changed();
  const stop =
    row.suppressed !== 1 && target ? await stopCaseOf(ctx.env.DB, actor, reset.caseId, now) : null;
  if (row.suppressed !== 1 && !stop) throw changed();
  const policy = ProfileSharingPolicySchema.parse(JSON.parse(row.terms));
  if (
    policy.channel !== 'staff_view' ||
    policy.purpose !== 'day_pass_eligibility' ||
    !(
      policy.audienceId === 'staff' ||
      policy.audienceId === 'front-desk' ||
      (policy.audienceId === 'manager' && actor.staff?.role === 'manager') ||
      policy.audienceId === `session/${device.sessionId}`
    )
  )
    throw changed();
  const scope = {
    orgId: actor.orgId,
    mode: 'test' as const,
    passId: row.passId,
    relationshipId: row.relationshipId,
    relationshipGeneration: row.relationshipGeneration,
    ownerGeneration: row.ownerGeneration,
  };
  const [digest, fields, outputs] = await Promise.all([
    profileNoticeDigest({
      ...scope,
      id: row.requestId,
      passPolicyId: row.passPolicyId,
      subjectId: row.subjectId,
      linkId: row.linkId,
      profileId: row.profileId,
      state: row.state as DecisionRequest['state'],
      revision: row.requestRevision,
      required: 1,
      askAt: row.askAt,
      termsJson: row.terms,
      policyEpoch: row.policyEpoch,
    }),
    resetFields(ctx.env.DB, actor, reset.approvalId),
    prepareProfileOutputs(ctx, scope, policy.outputs),
  ]);
  if (
    digest !== reset.noticeDigest ||
    fields.length !== policy.outputs.length ||
    outputs.fields.some(
      (f) =>
        !f.available ||
        !fields.some(
          (g) => g.output === f.output && g.version === f.version && g.assurance === f.assurance,
        ),
    )
  )
    throw changed();
  return {
    reset: target
      ? {
          ...reset,
          scannerId: target.scannerId,
          sessionId: target.sessionId,
          staffId: target.staffId,
          actionId: target.actionId,
          operationKey: target.operationKey,
          expiresAt: Math.min(reset.expiresAt, target.expiresAt),
        }
      : reset,
    target,
    targetProof,
    row,
    policy,
    staff,
    actorDigest,
    checks: [...outputs.checks, resetCheck(row, reset, now, fields, stop ?? undefined)],
    targetChecks:
      target && targetProof && origin
        ? [
            resetTargetCheck(target, now),
            kioskResetOriginCheck(origin, now),
            ...presentationChecks(actor, targetProof, now),
          ]
        : [],
  };
}
