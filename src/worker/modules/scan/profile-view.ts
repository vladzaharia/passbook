import { meets } from '../../../shared/contracts/assurance.ts';
import { ProfileSharingPolicySchema } from '../../../shared/contracts/profile-sharing.ts';
import type { StaffProfileView, ViewProfile } from '../../../shared/contracts/scan-profile-view.ts';
import { AppError, ForbiddenError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { profileEnabledForScanner, recordProfileEvent } from '../people/profile-rollout.ts';
import { staffOutputs } from '../people/release.ts';
import type { ScanActor } from './actor.ts';
import { mayIdentify } from './identify-scope.ts';
import { compareVisits } from './observations.ts';
import { activeDecision } from './profile-approval.ts';
import { profileActorDigest, requireProfileScanner } from './profile-checks.ts';
import { reviewOf } from './repo-profile-checks.ts';
import { type ViewerReceipt, viewerReceipt } from './repo-profile-outcome.ts';
import { grantView, viewAttempt } from './repo-profile-view.ts';
import { scanEpochsOf } from './scan-epochs.ts';

const desk = { step: 'desk' } as const;
const viewed = { step: 'viewed' } as const;
function audienceAllows(actor: ScanActor, audienceId: string) {
  if (audienceId === 'staff' || audienceId === 'front-desk') return true;
  if (audienceId === 'manager') return actor.staff?.role === 'manager';
  return audienceId === `session/${actor.scanningSession?.id}`;
}

export async function viewProfile(
  ctx: ServiceContext,
  actor: ScanActor,
  attemptId: string,
  input: ViewProfile,
): Promise<StaffProfileView> {
  const device = requireProfileScanner(actor);
  if (!profileEnabledForScanner(ctx, 'views', actor)) return desk;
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
  const [attempt, actorDigest, existing] = await Promise.all([
    viewAttempt(ctx.env.DB, actor, attemptId),
    profileActorDigest(actor),
    viewerReceipt(ctx.env.DB, actor, attemptId),
  ]);
  if (!attempt || attempt.actorDigest !== actorDigest) return desk;
  if (existing && input.operation === 'open') return viewed;
  if (
    input.operation !== 'open' &&
    (!existing || existing.viewId !== input.receiptId || existing.actorDigest !== actorDigest)
  )
    return desk;
  if (
    attempt.state !== 'waiting' ||
    attempt.expiresAt <= ctx.clock.now() ||
    (existing && existing.expiresAt <= ctx.clock.now())
  )
    return desk;
  const row = await reviewOf(ctx.env.DB, actor, attempt.passId);
  if (
    !row ||
    row.requestId !== attempt.requestId ||
    (row.boundAttempt &&
      row.boundAttempt !== attemptId &&
      (!row.lobbyDeadline || row.lobbyDeadline <= ctx.clock.now())) ||
    !row.decisionId ||
    !row.checkRevision ||
    (row.delegationUntil !== null && row.delegationUntil <= ctx.clock.now()) ||
    row.approvedAt === null
  )
    return desk;
  const policy = ProfileSharingPolicySchema.parse(JSON.parse(row.terms));
  if (!audienceAllows(actor, policy.audienceId)) return desk;
  const decision = await activeDecision(ctx, actor, row);
  const now = ctx.clock.now();
  const expiresAt = Math.min(
    now + 15000,
    row.boundAttempt && row.lobbyDeadline ? row.lobbyDeadline : Infinity,
    attempt.expiresAt,
    row.delegationUntil ?? Infinity,
    row.approvedAt + policy.durationSeconds * 1000,
  );
  if (expiresAt <= now) return desk;
  const id = ctx.ids.id();
  let receipt: ViewerReceipt = {
    ...device,
    id,
    viewId: id,
    attemptId,
    passId: row.passId,
    requestId: row.requestId,
    decisionId: row.decisionId,
    requestRevision: row.requestRevision,
    checkRevision: row.checkRevision,
    profileRevision: row.profileRevision,
    recoveryEpoch: row.recoveryEpoch,
    userAccessRevision: row.userAccessRevision,
    staffId: staff.id,
    staffAuthEpoch: staff.auth,
    actorDigest,
    expiresAt,
    outcome: null,
    outcomeKey: null,
    state: 'waiting',
    attemptExpiresAt: attempt.expiresAt,
    policyEpoch: row.policyEpoch,
  };
  if (existing) {
    if (
      existing.outcome !== null ||
      existing.expiresAt <= now ||
      existing.expiresAt > expiresAt ||
      existing.staffId !== staff.id ||
      existing.staffAuthEpoch !== staff.auth ||
      existing.decisionId !== row.decisionId ||
      existing.recoveryEpoch !== row.recoveryEpoch ||
      existing.userAccessRevision !== row.userAccessRevision ||
      existing.requestRevision !== row.requestRevision ||
      existing.policyEpoch !== row.policyEpoch ||
      existing.checkRevision !== row.checkRevision
    )
      return desk;
    if (input.operation === 'history') {
      if (existing.profileRevision !== row.profileRevision) return desk;
      const outputs = staffOutputs(policy, row.profileRevision, now);
      if (!outputs) return desk;
      const { prior } = await compareVisits(ctx.env.DB, actor, policy, existing, outputs, now);
      if (!prior) return desk;
      await grantView(ctx, actor, row, decision, existing, 'unchanged', prior.scanId);
      if (ctx.clock.now() >= existing.expiresAt) return desk;
      return { step: 'history', receiptId: existing.viewId, previousName: prior.name };
    }
    if (existing.profileRevision === row.profileRevision) {
      await grantView(ctx, actor, row, decision, existing, 'unchanged');
      return { step: 'unchanged' };
    }
    if (
      decision.once ||
      policy.updates !== 'follow_updates' ||
      existing.profileRevision > row.profileRevision
    )
      return desk;
    receipt = { ...existing, viewId: id, profileRevision: row.profileRevision };
  }
  const outputs = staffOutputs(policy, row.profileRevision, now);
  if (!outputs) return desk;
  const { prior, earlierPortraits } = await compareVisits(
    ctx.env.DB,
    actor,
    policy,
    receipt,
    outputs,
    now,
  );
  try {
    await grantView(ctx, actor, row, decision, receipt, existing ? 'refresh' : policy.use);
  } catch (error) {
    recordProfileEvent(
      ctx,
      'views',
      error instanceof AppError && error.status === 409 ? 'conflict' : 'error',
    );
    // Only the original, authorized opener receives values. A concurrent retry gets status.
    if (error instanceof AppError && error.status === 409 && input.operation === 'open') {
      const winner = await viewerReceipt(ctx.env.DB, actor, attemptId);
      if (winner?.actorDigest === actorDigest) return viewed;
    }
    throw error;
  }
  if (ctx.clock.now() >= receipt.expiresAt || !profileEnabledForScanner(ctx, 'views', actor))
    return desk;
  recordProfileEvent(ctx, 'views', 'propagated', ctx.clock.now() - row.approvedAt);
  return {
    step: 'display',
    receiptId: receipt.viewId,
    expiresAt: receipt.expiresAt,
    use: policy.use,
    outputs,
    ...(prior ? { nameChanged: true as const } : {}),
    ...(earlierPortraits ? { earlierPortraits } : {}),
  };
}
