import { ProfileSharingPolicySchema } from '../../../shared/contracts/profile-sharing.ts';
import { isKioskRole } from '../../../shared/scan-roles.ts';
import type { Check } from '../../platform/authority-checks.ts';
import { exists } from '../../platform/authority-cond.ts';
import { gt } from '../../platform/authority-expr.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { kioskAdmissionChecks } from '../kiosk/repo-profile-admit.ts';
import { cardReview } from '../people/card-outcome.ts';
import { profileEnabledForScanner } from '../people/profile-rollout.ts';
import { stopCaseOf } from '../people/repo-profile-stop.ts';
import { type ActRequest, requestHashOf } from './act-claim.ts';
import type { ScanActor } from './actor.ts';
import { consumePresentation, readPresentation } from './presentation-proof.ts';
import { approvalChecks, declined } from './profile-approval.ts';
import { profileActorDigest, requireProfileScanner } from './profile-checks.ts';
import { bindDeskAdmission } from './profile-desk-admission.ts';
import { profilePresentation } from './profile-presentation.ts';
import { prepareResetReview } from './profile-reset.ts';
import { hasCardReview } from './repo-card-admission.ts';
import { attemptOf, currentReview, reviewOf } from './repo-profile-checks.ts';
import { viewerReceipt } from './repo-profile-outcome.ts';
import { matchedReset, resetReview } from './repo-profile-reset.ts';
import { consumeResetTarget } from './repo-profile-reset-target.ts';
import { deskSkipCheck, deskSkipOf } from './repo-profile-skip.ts';

export interface ProfileAdmission {
  passId: string;
  checks: Check[];
  commitFence?: Check[];
}

export async function authorizeProfileAdmission(
  ctx: ServiceContext,
  actor: ScanActor,
  req: ActRequest,
) {
  if (!req.continuation) return;
  if (!profileEnabledForScanner(ctx, 'views', actor)) throw declined();
  const kiosk = req.kioskDesk;
  if (!kiosk) requireProfileScanner(actor);
  else if (
    !isKioskRole(actor.scanner?.deviceRole) ||
    req.via !== 'kiosk_scan' ||
    req.presentation ||
    req.input.method !== 'nfc' ||
    !('passId' in req.input) ||
    req.input.passId !== kiosk.handoff.attempt.passId ||
    req.actionId !== kiosk.handoff.attempt.actionId ||
    req.idempotencyKey !== kiosk.handoff.attempt.operationKey ||
    req.direction !== 'in' ||
    kiosk.handoff.manager.expiresAt <= ctx.clock.now()
  )
    throw declined();
  if (
    actor.mode !== 'test' ||
    (req.input.method === 'nfc') !== !!(req.presentation || kiosk) ||
    req.group ||
    req.origin ||
    req.approval ||
    req.overrideOf ||
    req.redeem ||
    req.override ||
    req.approveAs ||
    (!kiosk && req.via) ||
    req.unverified ||
    req.onWin ||
    req.gateConds ||
    req.onWinTables
  )
    throw declined();
  if (await hasCardReview(ctx.env.DB, actor, req.continuation)) {
    const { receipt, checks, now } = await cardReview(ctx, actor, req.continuation, kiosk);
    if (
      receipt.outcome !== 'matched' ||
      (kiosk && (receipt.caseId !== kiosk.caseId || receipt.actionId !== req.actionId)) ||
      (!kiosk && !req.presentation && req.input.method !== 'manual') ||
      !('passId' in req.input) ||
      req.input.passId !== receipt.passId ||
      req.idempotencyKey !== receipt.operationKey
    )
      throw declined();
    req.profileAdmission = { passId: receipt.passId, checks };
    req.onWinTables = ['profile_card_views'];
    req.onWin = (g, _scanId, won) => {
      g.update('profile_card_views', {
        where: { id: receipt.id, pass_id: receipt.passId, used_at: null, outcome: 'matched' },
        set: { used_at: now },
        when: won,
      });
      g.assert('lineage', [exists('profile_card_views', { id: receipt.id, used_at: now })], {
        when: won,
      });
    };
    if (kiosk) {
      checks.push(...kioskAdmissionChecks(kiosk, now, receipt.id));
      return;
    }
    return bindDeskAdmission(ctx, actor, req, receipt);
  }
  const skip = await deskSkipOf(ctx.env.DB, actor, req.continuation);
  if (skip) {
    const now = ctx.clock.now();
    const digest = await profileActorDigest(actor);
    const row = await reviewOf(ctx.env.DB, actor, skip.passId);
    const stop =
      kiosk?.handoff.attempt.state === 'closed'
        ? await stopCaseOf(ctx.env.DB, actor, skip.caseId, now)
        : null;
    if (
      !row ||
      (kiosk && (skip.caseId !== kiosk.caseId || skip.actionId !== req.actionId)) ||
      skip.usedAt !== null ||
      skip.expiresAt <= now ||
      skip.actorDigest !== digest ||
      skip.scannerId !== actor.scanner?.id ||
      skip.sessionId !== actor.scanningSession?.id ||
      skip.staffId !== actor.staff?.id ||
      skip.admissionOperationKey !== req.idempotencyKey ||
      skip.requestId !== row.requestId ||
      skip.relationshipId !== row.relationshipId ||
      skip.relationshipGeneration !== row.relationshipGeneration ||
      skip.policyEpoch !== row.policyEpoch ||
      skip.checkRevision !== (row.checkRevision ?? 0) ||
      skip.requestRevision !== row.requestRevision ||
      (kiosk?.handoff.attempt.state === 'closed'
        ? !stop ||
          row.suppressed === 1 ||
          stop.attemptId !== kiosk.handoff.attempt.id ||
          stop.guestDigest !== kiosk.handoff.attempt.guestDigest ||
          stop.passId !== row.passId ||
          stop.requestId !== row.requestId ||
          stop.requestRevision !== row.requestRevision ||
          stop.actionId !== req.actionId ||
          stop.operationKey !== req.idempotencyKey
        : row.suppressed !== 1)
    )
      throw declined();
    const policy = ProfileSharingPolicySchema.parse(JSON.parse(row.terms));
    if (!policy.deskSkip?.allowed || skip.expiresAt > policy.deskSkip.notAfter) throw declined();
    req.profileAdmission = {
      passId: row.passId,
      checks: [
        deskSkipCheck(row, skip, now, stop ?? undefined),
        ...(stop ? [currentReview(row)] : []),
      ],
    };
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
    if (kiosk) {
      req.profileAdmission.checks.push(...kioskAdmissionChecks(kiosk, now));
      return;
    }
    return bindDeskAdmission(ctx, actor, req, skip);
  }
  if (kiosk) throw declined();
  const resetRef = await resetReview(ctx.env.DB, actor, req.continuation);
  if (resetRef) {
    const { reset, row, staff, actorDigest, checks, target, targetProof, targetChecks } =
      await prepareResetReview(ctx, actor, req.continuation);
    const now = ctx.clock.now();
    if (
      reset.operationKey !== req.idempotencyKey ||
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
      matchedReset(viewId, row.passId, reset.invitationId, now, staff.id, staff.auth, actorDigest),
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
    if (target) {
      if (
        !targetProof ||
        !req.presentation ||
        !('passId' in req.input) ||
        req.input.passId !== row.passId ||
        (req.actionId !== target.actionId && req.actionId !== 'auto')
      )
        throw declined();
      const proof = await readPresentation(ctx, actor, req.presentation);
      if (
        proof.id !== target.presentationId ||
        proof.id !== targetProof.id ||
        proof.passId !== row.passId ||
        proof.operationKey !== req.idempotencyKey ||
        proof.actionId !== target.sourceActionId
      )
        throw declined();
      req.actionId = target.actionId;
      req.profileAdmission.commitFence = targetChecks;
      const commit = req.onWin;
      req.onWinTables = [...(req.onWinTables ?? []), 'profile_reset_targets', 'scan_presentations'];
      req.onWin = (g, scanId, won) => {
        consumeResetTarget(g, target, won);
        consumePresentation(g, proof, ctx.clock.now(), won);
        commit?.(g, scanId, won);
      };
      return;
    }
    return bindDeskAdmission(ctx, actor, req, reset);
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
