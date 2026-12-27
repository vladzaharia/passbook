import { meets } from '../../../shared/contracts/assurance.ts';
import { ProfileSharingPolicySchema } from '../../../shared/contracts/profile-sharing.ts';
import type { DeskResetOutcome } from '../../../shared/contracts/scan-profile-desk.ts';
import type { StaffProfileView } from '../../../shared/contracts/scan-profile-view.ts';
import { exists } from '../../platform/authority-cond.ts';
import { gt } from '../../platform/authority-expr.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { AppError, ConflictError, ForbiddenError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { profileNoticeDigest } from '../people/decision.ts';
import { prepareProfileOutputs } from '../people/profile-outputs.ts';
import { profileEnabledForScanner } from '../people/profile-rollout.ts';
import { staffOutputs } from '../people/release.ts';
import type { DecisionRequest } from '../people/repo-decision-read.ts';
import type { ScanActor } from './actor.ts';
import { mayIdentify } from './identify-scope.ts';
import { profileActorDigest, requireProfileScanner } from './profile-checks.ts';
import { reviewOf } from './repo-profile-checks.ts';
import { resetCheck, resetFields, resetReview } from './repo-profile-reset.ts';
import { scanEpochsOf } from './scan-epochs.ts';
import { scanWriteGrant } from './scan-write-grant.ts';

const changed = () => new ConflictError('Check this presentation again.', 'PROFILE_VIEW_CHANGED');
function qualified(actor: ScanActor) {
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
  const { device, staff } = qualified(actor);
  const now = ctx.clock.now();
  const reset = await resetReview(ctx.env.DB, actor, id);
  if (
    reset?.state !== 'approved' ||
    reset.expiresAt <= now ||
    reset.scannerId !== device.scannerId ||
    reset.sessionId !== device.sessionId ||
    reset.staffId !== staff.id
  )
    throw changed();
  const row = await reviewOf(ctx.env.DB, actor, reset.passId);
  if (
    !row ||
    row.requestId !== reset.requestId ||
    row.suppressed !== 1 ||
    row.requestRevision <= 0 ||
    row.profileRevision !== reset.profileRevision ||
    row.recoveryEpoch !== reset.recoveryEpoch ||
    row.userAccessRevision !== reset.accessRevision
  )
    throw changed();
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
  const [digest, fields, outputs, actorDigest] = await Promise.all([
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
    profileActorDigest(actor),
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
    reset,
    row,
    policy,
    staff,
    actorDigest,
    checks: [...outputs.checks, resetCheck(row, reset, now, fields)],
  };
}
export async function openResetView(
  ctx: ServiceContext,
  actor: ScanActor,
  id: string,
): Promise<StaffProfileView> {
  const { reset, row, policy, staff, actorDigest, checks } = await prepareResetReview(
    ctx,
    actor,
    id,
  );
  if (reset.viewId) {
    if (
      reset.actorDigest !== actorDigest ||
      reset.staffAuthEpoch !== staff.auth ||
      reset.outcome !== null ||
      reset.consumedAt !== null ||
      !reset.viewExpiresAt ||
      reset.viewExpiresAt <= ctx.clock.now()
    )
      return { step: 'desk' };
    return { step: 'viewed' };
  }
  const now = ctx.clock.now();
  const expiresAt = Math.min(now + 15000, reset.expiresAt);
  const outputs = staffOutputs(policy, row.profileRevision, now);
  if (!outputs || expiresAt <= now) return { step: 'desk' };
  const viewId = ctx.ids.id();
  const g = scanWriteGrant(ctx, actor, {
    purpose: 'org_mode.scan.profile_reset_view',
    target: row.passId,
    now,
    tables: ['profile_reset_views'],
    checks,
  });
  g.insertSelect(
    'profile_reset_views',
    [
      'id',
      'pass_id',
      'request_id',
      'invitation_id',
      'approval_id',
      'scanner_id',
      'session_id',
      'staff_id',
      'staff_auth_epoch',
      'actor_digest',
      'opened_at',
      'expires_at',
    ],
    [
      viewId,
      row.passId,
      row.requestId,
      reset.invitationId,
      reset.approvalId,
      reset.scannerId,
      reset.sessionId,
      reset.staffId,
      staff.auth,
      actorDigest,
      now,
      expiresAt,
    ],
  );
  g.audit({
    at: now,
    orgId: actor.orgId,
    actorType: 'scanner',
    actorId: reset.scannerId,
    action: 'profile.reset_viewed',
    targetType: 'profile_request',
    targetId: row.requestId,
    requestId: ctx.requestId,
    ipPrefix: null,
    detail: null,
  });
  try {
    await g.commit();
  } catch (error) {
    if (
      classifyD1Error(error)?.kind === 'unique' ||
      (error instanceof AppError && error.status === 409)
    ) {
      const latest = await prepareResetReview(ctx, actor, id);
      if (
        latest.reset.viewId &&
        latest.reset.actorDigest === latest.actorDigest &&
        latest.reset.staffAuthEpoch === latest.staff.auth &&
        latest.reset.outcome === null &&
        latest.reset.consumedAt === null &&
        latest.reset.viewExpiresAt &&
        latest.reset.viewExpiresAt > ctx.clock.now()
      )
        return { step: 'viewed' };
    }
    throw error;
  }
  if (ctx.clock.now() >= expiresAt) return { step: 'desk' };
  return { step: 'display', receiptId: viewId, expiresAt, use: 'once', outputs };
}
export async function recordResetOutcome(
  ctx: ServiceContext,
  actor: ScanActor,
  input: DeskResetOutcome,
) {
  const { reset, row, staff, actorDigest, checks } = await prepareResetReview(
    ctx,
    actor,
    input.invitationId,
  );
  const now = ctx.clock.now();
  if (
    reset.viewId !== input.receiptId ||
    reset.actorDigest !== actorDigest ||
    reset.staffAuthEpoch !== staff.auth ||
    !reset.viewExpiresAt ||
    reset.viewExpiresAt <= now ||
    reset.consumedAt !== null
  )
    throw changed();
  if (reset.outcome !== null) {
    if (reset.outcome !== input.outcome || reset.outcomeKey !== input.idempotencyKey)
      throw changed();
    return input.outcome === 'matched'
      ? { step: 'continue' as const, continuation: reset.invitationId }
      : { step: 'desk' as const };
  }
  const g = scanWriteGrant(ctx, actor, {
    purpose: 'org_mode.scan.profile_reset_outcome',
    target: row.passId,
    now,
    tables: ['profile_reset_views'],
    checks,
  });
  g.update('profile_reset_views', {
    where: {
      id: reset.viewId,
      pass_id: row.passId,
      invitation_id: reset.invitationId,
      outcome: null,
      expires_at: gt(now),
    },
    set: { outcome: input.outcome, outcome_key: input.idempotencyKey, recorded_at: now },
    require: 'one',
  });
  g.assert('lineage', [
    exists('profile_reset_views', {
      id: reset.viewId,
      outcome: input.outcome,
      outcome_key: input.idempotencyKey,
    }),
  ]);
  try {
    await g.commit();
  } catch (error) {
    if (error instanceof AppError && error.status === 409) {
      const latest = await prepareResetReview(ctx, actor, input.invitationId);
      if (
        latest.reset.viewId === input.receiptId &&
        latest.reset.actorDigest === latest.actorDigest &&
        latest.reset.staffAuthEpoch === latest.staff.auth &&
        latest.reset.outcome === input.outcome &&
        latest.reset.outcomeKey === input.idempotencyKey &&
        latest.reset.consumedAt === null &&
        latest.reset.viewExpiresAt &&
        latest.reset.viewExpiresAt > ctx.clock.now()
      )
        return input.outcome === 'matched'
          ? { step: 'continue' as const, continuation: input.invitationId }
          : { step: 'desk' as const };
    }
    throw error;
  }
  return input.outcome === 'matched'
    ? { step: 'continue' as const, continuation: reset.invitationId }
    : { step: 'desk' as const };
}
