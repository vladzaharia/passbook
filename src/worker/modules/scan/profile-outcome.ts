import type { ProfileOutcome } from '../../../shared/contracts/scan-profile-checks.ts';
import { ConflictError, ForbiddenError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { profileEnabledForScanner } from '../people/profile-rollout.ts';
import type { ScanActor } from './actor.ts';
import { approvalChecks } from './profile-approval.ts';
import { profileActorDigest, requireProfileScanner } from './profile-checks.ts';
import { reviewOf } from './repo-profile-checks.ts';
import { commitOutcome, viewerReceipt } from './repo-profile-outcome.ts';

const changed = () => new ConflictError('Check this presentation again.', 'PROFILE_VIEW_CHANGED');

export async function prepareViewerReceipt(
  ctx: ServiceContext,
  actor: ScanActor,
  attemptId: string,
  receiptId: string,
) {
  const device = requireProfileScanner(actor);
  if (!actor.staff || !['manager', 'desk'].includes(actor.role ?? '')) throw new ForbiddenError();
  const receipt = await viewerReceipt(ctx.env.DB, actor, attemptId);
  if (
    !receipt ||
    receipt.viewId !== receiptId ||
    receipt.staffId !== actor.staff.id ||
    receipt.scannerId !== device.scannerId ||
    receipt.sessionId !== device.sessionId ||
    receipt.actorDigest !== (await profileActorDigest(actor))
  )
    throw changed();
  return receipt;
}

export async function recordProfileOutcome(
  ctx: ServiceContext,
  actor: ScanActor,
  attemptId: string,
  input: ProfileOutcome,
) {
  if (input.outcome === 'matched' && !profileEnabledForScanner(ctx, 'views', actor))
    throw changed();
  const receipt = await prepareViewerReceipt(ctx, actor, attemptId, input.receiptId);
  if (receipt.outcome !== null) {
    if (receipt.outcomeKey !== input.idempotencyKey || receipt.outcome !== input.outcome)
      throw changed();
  } else {
    if (receipt.expiresAt <= ctx.clock.now() || receipt.state !== 'waiting') throw changed();
    const row = await reviewOf(ctx.env.DB, actor, receipt.passId);
    if (!row) throw changed();
    const { checks } = await approvalChecks(ctx, actor, row, receipt);
    await commitOutcome(ctx, actor, row, receipt, input, checks);
  }
  return { step: input.outcome === 'matched' ? ('recorded' as const) : ('desk' as const) };
}
