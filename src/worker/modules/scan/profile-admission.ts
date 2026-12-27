import { ProfileSharingPolicySchema } from '../../../shared/contracts/profile-sharing.ts';
import type { Check } from '../../platform/authority-checks.ts';
import { exists, tenantCheck } from '../../platform/authority-cond.ts';
import { gt } from '../../platform/authority-expr.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { profileNoticeDigest } from '../people/decision.ts';
import { prepareProfileOutputs } from '../people/profile-outputs.ts';
import { type ActRequest, requestHashOf } from './act-claim.ts';
import type { ScanActor } from './actor.ts';
import { profileActorDigest, requireProfileScanner } from './profile-checks.ts';
import { profilePresentation } from './profile-presentation.ts';
import { prepareResetReview } from './profile-reset.ts';
import { attemptOf, type Review, reviewOf } from './repo-profile-checks.ts';
import {
  boundReceipt,
  grantFields,
  type ViewerReceipt,
  viewerReceipt,
} from './repo-profile-outcome.ts';
import { resetReview } from './repo-profile-reset.ts';
import { deskSkipCheck, deskSkipOf } from './repo-profile-skip.ts';

const declined = () =>
  new ConflictError('This presentation requires a fresh check.', 'PROFILE_REVIEW_REQUIRED');

export async function activeDecision(ctx: ServiceContext, actor: ScanActor, row: Review) {
  const policy = ProfileSharingPolicySchema.parse(JSON.parse(row.terms));
  const now = ctx.clock.now();
  if (
    row.state !== 'approved' ||
    row.suppressed !== 0 ||
    !row.decisionId ||
    !row.checkRevision ||
    row.approvedAt === null ||
    row.approvedAt + policy.durationSeconds * 1000 <= now ||
    policy.purpose !== 'day_pass_eligibility' ||
    policy.channel !== 'staff_view' ||
    !policy.allowedRequired.includes(true) ||
    !policy.allowedAskAt.includes(row.askAt) ||
    row.ownerGeneration <= 0
  )
    throw declined();
  const scope = {
    orgId: actor.orgId,
    mode: 'test' as const,
    passId: row.passId,
    relationshipId: row.relationshipId,
    relationshipGeneration: row.relationshipGeneration,
    ownerGeneration: row.ownerGeneration,
  };
  const [digest, grant, outputs] = await Promise.all([
    profileNoticeDigest({
      ...scope,
      id: row.requestId,
      passPolicyId: row.passPolicyId,
      subjectId: row.subjectId,
      linkId: row.linkId,
      profileId: row.profileId,
      state: 'approved',
      revision: row.requestRevision,
      required: 1,
      askAt: row.askAt,
      termsJson: row.terms,
      policyEpoch: row.policyEpoch,
    }),
    grantFields(ctx.env.DB, actor, row.decisionId),
    prepareProfileOutputs(ctx, scope, policy.outputs),
  ]);
  if (
    grant.length !== policy.outputs.length ||
    outputs.fields.some(
      (field) =>
        !field.available ||
        !grant.some(
          (g) =>
            g.output === field.output &&
            (g.version === field.version ||
              (policy.use === 'ongoing' && policy.updates === 'follow_updates')) &&
            g.assurance === field.assurance,
        ),
    )
  )
    throw declined();
  return { digest, fields: grant, once: policy.use === 'once' };
}

export async function approvalChecks(
  ctx: ServiceContext,
  actor: ScanActor,
  row: Review,
  v: ViewerReceipt,
) {
  const now = ctx.clock.now();
  if (
    row.policyEpoch !== v.policyEpoch ||
    row.passId !== v.passId ||
    row.requestId !== v.requestId ||
    row.decisionId !== v.decisionId ||
    row.requestRevision !== v.requestRevision ||
    row.checkRevision !== v.checkRevision ||
    row.recoveryEpoch !== v.recoveryEpoch ||
    row.profileRevision !== v.profileRevision ||
    row.userAccessRevision !== v.userAccessRevision ||
    v.attemptExpiresAt <= now
  )
    throw declined();
  const { digest, fields, once } = await activeDecision(ctx, actor, row);
  return { checks: boundReceipt(row, v, now, digest, fields, once), once };
}

export interface ProfileAdmission {
  passId: string;
  checks: Check[];
}

export async function authorizeProfileAdmission(
  ctx: ServiceContext,
  actor: ScanActor,
  req: ActRequest,
) {
  if (!req.continuation) return;
  requireProfileScanner(actor);
  if (
    actor.mode !== 'test' ||
    (req.input.method === 'nfc') !== !!req.presentation ||
    req.group ||
    req.origin ||
    req.approval ||
    req.overrideOf ||
    req.redeem ||
    req.override ||
    req.approveAs ||
    req.via ||
    req.unverified ||
    req.onWin ||
    req.gateConds ||
    req.onWinTables
  )
    throw declined();
  const skip = await deskSkipOf(ctx.env.DB, actor, req.continuation);
  if (skip) {
    const now = ctx.clock.now();
    const digest = await profileActorDigest(actor);
    const row = await reviewOf(ctx.env.DB, actor, skip.passId);
    if (
      !row ||
      skip.usedAt !== null ||
      skip.expiresAt <= now ||
      skip.actorDigest !== digest ||
      skip.scannerId !== actor.scanner?.id ||
      skip.sessionId !== actor.scanningSession?.id ||
      skip.staffId !== actor.staff?.id ||
      skip.admissionOperationKey !== req.idempotencyKey ||
      skip.actionId !== req.actionId ||
      skip.requestId !== row.requestId ||
      skip.relationshipId !== row.relationshipId ||
      skip.relationshipGeneration !== row.relationshipGeneration ||
      skip.policyEpoch !== row.policyEpoch ||
      skip.checkRevision !== row.checkRevision ||
      skip.requestRevision !== row.requestRevision ||
      row.suppressed !== 1
    )
      throw declined();
    const policy = ProfileSharingPolicySchema.parse(JSON.parse(row.terms));
    if (!policy.deskSkip?.allowed || skip.expiresAt > policy.deskSkip.notAfter) throw declined();
    req.profileAdmission = { passId: row.passId, checks: [deskSkipCheck(row, skip, now)] };
    req.onWinTables = ['profile_check_exceptions'];
    req.onWin = (g, _scanId, won) => {
      g.update('profile_check_exceptions', {
        where: { id: skip.id, pass_id: row.passId, used_at: null },
        set: { used_at: now },
        when: won,
      });
      g.assert('lineage', [exists('profile_check_exceptions', { id: skip.id, used_at: now })], {
        when: won,
      });
    };
    return;
  }
  const resetRef = await resetReview(ctx.env.DB, actor, req.continuation);
  if (resetRef) {
    const { reset, row, staff, actorDigest, checks } = await prepareResetReview(
      ctx,
      actor,
      req.continuation,
    );
    const now = ctx.clock.now();
    if (
      reset.operationKey !== req.idempotencyKey ||
      reset.actionId !== req.actionId ||
      reset.outcome !== 'matched' ||
      !reset.viewId ||
      reset.viewExpiresAt === null ||
      reset.viewExpiresAt <= now ||
      reset.consumedAt !== null ||
      reset.actorDigest !== actorDigest ||
      reset.staffAuthEpoch !== staff.auth
    )
      throw declined();
    const viewId = reset.viewId;
    checks.push(
      tenantCheck(
        'lineage',
        `EXISTS(SELECT 1 FROM profile_reset_views v WHERE v.org_id={org} AND v.mode={mode}
      AND v.id=? AND v.pass_id=? AND v.invitation_id=? AND v.outcome='matched' AND v.consumed_at IS NULL AND v.expires_at>?
      AND v.staff_id=? AND v.staff_auth_epoch=? AND v.actor_digest=?)`,
        [viewId, row.passId, reset.invitationId, now, staff.id, staff.auth, actorDigest],
      ),
    );
    req.profileAdmission = { passId: row.passId, checks };
    req.onWinTables = ['profile_reset_invitations', 'profile_reset_views'];
    req.onWin = (g, _scanId, won) => {
      g.update('profile_reset_views', {
        where: {
          id: viewId,
          pass_id: row.passId,
          invitation_id: reset.invitationId,
          outcome: 'matched',
          consumed_at: null,
          expires_at: gt(now),
        },
        set: { consumed_at: now },
        when: won,
      });
      g.update('profile_reset_invitations', {
        where: {
          id: reset.invitationId,
          pass_id: row.passId,
          request_id: row.requestId,
          state: 'approved',
          expires_at: gt(now),
        },
        set: { state: 'used' },
        when: won,
      });
      g.assert(
        'lineage',
        [
          exists('profile_reset_views', { id: viewId, consumed_at: now }),
          exists('profile_reset_invitations', { id: reset.invitationId, state: 'used' }),
        ],
        { when: won },
      );
    };
    return;
  }
  const [attempt, inputDigest, actorDigest] = await Promise.all([
    attemptOf(ctx.env.DB, actor, req.idempotencyKey),
    requestHashOf({ ...req, continuation: undefined }),
    profileActorDigest(actor),
  ]);
  if (
    !attempt ||
    attempt.id !== req.continuation ||
    attempt.state !== 'ready' ||
    attempt.expiresAt <= ctx.clock.now() ||
    attempt.inputDigest !== inputDigest ||
    attempt.actorDigest !== actorDigest
  )
    throw declined();
  const [row, receipt] = await Promise.all([
    reviewOf(ctx.env.DB, actor, attempt.passId),
    viewerReceipt(ctx.env.DB, actor, attempt.id),
  ]);
  if (!row || !receipt || receipt.outcome !== 'matched' || receipt.state !== 'ready')
    throw declined();
  const { checks, once } = await approvalChecks(ctx, actor, row, receipt);
  const reserved = req.presentation
    ? await profilePresentation(ctx, actor, req.presentation)
    : undefined;
  const proof = reserved?.proof;
  if (
    proof &&
    (proof.passId !== row.passId ||
      proof.operationKey !== req.idempotencyKey ||
      proof.actionId !== req.actionId ||
      proof.relationshipId !== row.relationshipId ||
      proof.subjectId !== row.subjectId ||
      proof.policyEpoch !== row.policyEpoch)
  )
    throw declined();
  const now = ctx.clock.now();
  req.profileAdmission = {
    passId: row.passId,
    checks: reserved ? [...checks, ...reserved.checks(now)] : checks,
  };
  req.onWinTables = [
    'profile_review_attempts',
    'profile_observations',
    ...(reserved ? [reserved.table] : []),
    ...(once ? ['profile_requests'] : []),
  ];
  req.onWin = (g, scanId, won) => {
    if (reserved) reserved.consume(g, ctx.clock.now(), won);
    g.update('profile_review_attempts', {
      where: { id: attempt.id, pass_id: row.passId, state: 'ready' },
      set: { state: 'used' },
      when: won,
    });
    g.assert('lineage', [exists('profile_review_attempts', { id: attempt.id, state: 'used' })], {
      when: won,
    });
    g.insertSelect(
      'profile_observations',
      ['pass_id', 'scan_id', 'view_id', 'created_at'],
      [row.passId, scanId, receipt.viewId, ctx.clock.now()],
      { when: won },
    );
    if (once) {
      g.update('profile_requests', {
        where: {
          id: row.requestId,
          pass_id: row.passId,
          state: 'approved',
          revision: row.requestRevision,
        },
        set: { state: 'used' },
        inc: ['revision'],
        when: won,
      });
      g.assert(
        'lineage',
        [
          exists('profile_requests', {
            id: row.requestId,
            state: 'used',
            revision: row.requestRevision + 1,
          }),
        ],
        { when: won },
      );
    }
  };
}
