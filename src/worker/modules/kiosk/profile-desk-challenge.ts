import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { createDeskChallenge } from '../people/desk-challenge.ts';
import { profileEnabledForScanner } from '../people/profile-rollout.ts';
import type { ScanActor } from '../scan/actor.ts';
import { presentationDevice } from '../scan/presentation-device.ts';
import { reviewOf } from '../scan/repo-profile-checks.ts';
import { guestDigest } from './profile-attempt.ts';
import { kioskAttemptAction } from './repo-profile-attempt.ts';

const missing = () =>
  new NotFoundError('This desk handoff is unavailable.', 'PROFILE_DESK_UNAVAILABLE');

/** The admission key and action are server-derived from the original private guest attempt. */
export async function kioskDeskScope(ctx: ServiceContext, actor: ScanActor, attemptId: string) {
  if (!profileEnabledForScanner(ctx, 'views', actor)) throw missing();
  const manager = (await presentationDevice(ctx, actor, 'kiosk')).manager;
  if (!manager) throw missing();
  const digest = await guestDigest(actor);
  const attempt = await kioskAttemptAction(ctx, actor, manager, attemptId, digest);
  if (!attempt || attempt.actionId === 'auto') throw missing();
  const review = await reviewOf(ctx.env.DB, actor, attempt.passId);
  if (
    !review ||
    review.requestId !== attempt.requestId ||
    review.relationshipId !== attempt.relationshipId ||
    review.relationshipGeneration !== attempt.relationshipGeneration ||
    (review.suppressed !== 1 && attempt.state !== 'closed')
  )
    throw missing();
  return { manager, review, attempt: { ...attempt, id: attemptId, guestDigest: digest } };
}

export async function createKioskDeskChallenge(
  ctx: ServiceContext,
  actor: ScanActor,
  input: { attemptId: string; idempotencyKey: string },
) {
  if (!profileEnabledForScanner(ctx, 'prompts', actor)) throw missing();
  const scope = await kioskDeskScope(ctx, actor, input.attemptId);
  return createDeskChallenge(
    ctx,
    actor,
    {
      idempotencyKey: input.idempotencyKey,
      actionId: scope.attempt.actionId,
      admissionOperationKey: scope.attempt.operationKey,
    },
    scope,
  );
}
