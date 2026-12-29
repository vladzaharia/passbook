import type { DeskResetOutcome } from '../../../shared/contracts/scan-profile-desk.ts';
import type { StaffProfileView } from '../../../shared/contracts/scan-profile-view.ts';
import { grantedBatch } from '../../platform/authority-batch.ts';
import { exists } from '../../platform/authority-cond.ts';
import { gt } from '../../platform/authority-expr.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { AppError, ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { staffOutputs } from '../people/release.ts';
import type { ScanActor } from './actor.ts';
import { prepareResetReview } from './profile-reset-prepare.ts';
import { scanWriteGrant } from './scan-write-grant.ts';

export { prepareResetReview } from './profile-reset-prepare.ts';

const changed = () => new ConflictError('Check this presentation again.', 'PROFILE_VIEW_CHANGED');

type PreparedReset = Awaited<ReturnType<typeof prepareResetReview>>;

function resetViewGrant(ctx: ServiceContext, actor: ScanActor, review: PreparedReset, now: number) {
  const scope = {
    purpose: 'org_mode.scan.profile_reset_view' as const,
    target: review.row.passId,
    now,
  };
  const g = scanWriteGrant(ctx, actor, {
    ...scope,
    tables: ['profile_reset_views'],
    checks: review.checks,
  });
  const commit = () => {
    if (!review.targetChecks.length) return g.commit();
    const target = scanWriteGrant(ctx, actor, { ...scope, checks: review.targetChecks });
    return grantedBatch(ctx.env.DB, [target, g]);
  };
  return { g, commit };
}

// The scanner keeps the disclosed fields visible on "viewed". Recheck the original
// authority and the still-open receipt together, without recording another disclosure.
async function confirmViewed(
  ctx: ServiceContext,
  actor: ScanActor,
  review: PreparedReset,
): Promise<StaffProfileView> {
  const { reset, actorDigest, staff } = review;
  const now = ctx.clock.now();
  if (
    !reset.viewId ||
    reset.actorDigest !== actorDigest ||
    reset.staffAuthEpoch !== staff.auth ||
    reset.outcome !== null ||
    reset.consumedAt !== null ||
    !reset.viewExpiresAt ||
    reset.viewExpiresAt <= now
  )
    return { step: 'desk' };
  const { g, commit } = resetViewGrant(ctx, actor, review, now);
  g.assert('lineage', [
    exists('profile_reset_views', {
      id: reset.viewId,
      pass_id: reset.passId,
      invitation_id: reset.invitationId,
      approval_id: reset.approvalId,
      scanner_id: reset.scannerId,
      session_id: reset.sessionId,
      staff_id: reset.staffId,
      staff_auth_epoch: staff.auth,
      actor_digest: actorDigest,
      outcome: null,
      consumed_at: null,
      expires_at: reset.viewExpiresAt,
    }),
  ]);
  try {
    await commit();
  } catch (error) {
    if (error instanceof AppError && error.status === 409) return { step: 'desk' };
    throw error;
  }
  return ctx.clock.now() < reset.viewExpiresAt ? { step: 'viewed' } : { step: 'desk' };
}

export async function openResetView(
  ctx: ServiceContext,
  actor: ScanActor,
  id: string,
): Promise<StaffProfileView> {
  const review = await prepareResetReview(ctx, actor, id);
  const { reset, row, policy, staff, actorDigest } = review;
  if (reset.viewId) return confirmViewed(ctx, actor, review);
  const now = ctx.clock.now();
  const expiresAt = Math.min(now + 15000, reset.expiresAt);
  const outputs = staffOutputs(policy, row.profileRevision, now);
  if (!outputs || expiresAt <= now) return { step: 'desk' };
  const viewId = ctx.ids.id();
  const { g, commit } = resetViewGrant(ctx, actor, review, now);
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
    await commit();
  } catch (error) {
    if (
      classifyD1Error(error)?.kind === 'unique' ||
      (error instanceof AppError && error.status === 409)
    ) {
      const latest = await prepareResetReview(ctx, actor, id);
      if (latest.reset.viewId) return confirmViewed(ctx, actor, latest);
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
  const { reset, row, staff, actorDigest, checks, targetChecks } = await prepareResetReview(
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
    const targetGuard = targetChecks.length
      ? scanWriteGrant(ctx, actor, {
          purpose: 'org_mode.scan.profile_reset_outcome',
          now,
          target: row.passId,
          checks: targetChecks,
        })
      : null;
    if (targetGuard) await grantedBatch(ctx.env.DB, [targetGuard, g]);
    else await g.commit();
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
