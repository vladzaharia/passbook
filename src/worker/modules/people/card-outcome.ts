import { ProfileSharingPolicySchema } from '../../../shared/contracts/profile-sharing.ts';
import type { CardOnlyOutcome } from '../../../shared/contracts/scan-card-only.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { KioskDeskOpen } from '../kiosk/profile-desk-types.ts';
import type { ScanActor } from '../scan/actor.ts';
import { profileActorDigest } from '../scan/profile-scanner.ts';
import { reviewOf } from '../scan/repo-profile-checks.ts';
import { requireCardManager } from './card-only.ts';
import { profileEnabledForScanner } from './profile-rollout.ts';
import { cardReceipt, cardReceiptCheck, writeCardOutcome } from './repo-card-outcome.ts';
import { cardCaseCheck, currentCard, currentCardReview } from './repo-exceptions.ts';
import { stopCaseCheck, stopCaseOf } from './repo-profile-stop.ts';

const changed = () => new ConflictError('Start a new card review.', 'CARD_REVIEW_CHANGED');

export async function cardReview(
  ctx: ServiceContext,
  actor: ScanActor,
  id: string,
  kiosk?: KioskDeskOpen,
) {
  const now = ctx.clock.now();
  const device = requireCardManager(actor, kiosk);
  if (!profileEnabledForScanner(ctx, 'views', actor)) throw changed();
  const digest = await profileActorDigest(actor);
  const receipt = await cardReceipt(ctx.env.DB, actor, device, digest, id, now);
  if (!receipt) throw changed();
  const row = await reviewOf(ctx.env.DB, actor, receipt.passId);
  const stop =
    row && row.suppressed !== 1 ? await stopCaseOf(ctx.env.DB, actor, receipt.caseId, now) : null;
  if (!row || (row.suppressed !== 1 && !stop) || row.requestId !== receipt.requestId)
    throw changed();
  const policy = ProfileSharingPolicySchema.parse(JSON.parse(row.terms));
  if (!policy.cardOnly || policy.cardOnly.notAfter < receipt.expiresAt) throw changed();
  const checks = [
    currentCardReview(row),
    currentCard(row, receipt),
    cardCaseCheck(row, receipt.caseId, receipt.presentationId, digest, receipt.revision, now, true),
    cardReceiptCheck(row, receipt, digest, now),
    ...(stop ? [stopCaseCheck(stop, now)] : []),
  ];
  if (
    kiosk &&
    (receipt.passId !== kiosk.handoff.attempt.passId ||
      receipt.requestId !== kiosk.handoff.attempt.requestId)
  )
    throw changed();
  return { receipt, checks, device, now, kiosk };
}

export async function recordCardOutcome(
  ctx: ServiceContext,
  actor: ScanActor,
  input: CardOnlyOutcome,
  kiosk?: KioskDeskOpen,
) {
  const review = await cardReview(ctx, actor, input.receiptId, kiosk);
  const { receipt } = review;
  if (receipt.outcome !== null) throw changed();
  await writeCardOutcome(ctx, actor, input, review);
  return input.outcome === 'matched'
    ? { step: 'continue' as const, continuation: receipt.id }
    : { step: 'desk' as const };
}
