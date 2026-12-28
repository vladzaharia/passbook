import { exists } from '../../platform/authority-cond.ts';
import { gt } from '../../platform/authority-expr.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ActRequest } from './act-claim.ts';
import type { ScanActor } from './actor.ts';
import { consumePresentation, readPresentation } from './presentation-proof.ts';
import { declined } from './profile-approval.ts';
import { bindDeskAdmission } from './profile-desk-admission.ts';
import { prepareResetReview } from './profile-reset.ts';
import { matchedReset } from './repo-profile-reset.ts';
import { consumeResetTarget } from './repo-profile-reset-target.ts';

export async function authorizeResetAdmission(
  ctx: ServiceContext,
  actor: ScanActor,
  req: ActRequest,
  continuation: string,
) {
  const { reset, row, staff, actorDigest, checks, target, targetProof, targetChecks } =
    await prepareResetReview(ctx, actor, continuation);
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
