import type {
  CustomerReviewCommand,
  CustomerReviewResult,
} from '../../../shared/contracts/profile-customer.ts';
import { derivedHmacKey } from '../../platform/crypto.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { ConflictError } from '../../platform/errors.ts';
import { sha256Hex, toBase64Url } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { checkStep } from '../people/check.ts';
import { profileEnabledForScanner } from '../people/profile-rollout.ts';
import type { ScanActor } from './actor.ts';
import { profileActorDigest, requireProfileScanner } from './profile-scanner.ts';
import { reviewOf } from './repo-profile-checks.ts';
import { priorStop, returnState, writeCustomerAction } from './repo-profile-customer.ts';
import { viewAttempt } from './repo-profile-view.ts';
import { scanEpochsOf } from './scan-epochs.ts';

const changed = () =>
  new ConflictError('Start a new check for this presentation.', 'PROFILE_ATTEMPT_CHANGED');

export async function customerReview(
  ctx: ServiceContext,
  actor: ScanActor,
  id: string,
  command: CustomerReviewCommand,
): Promise<CustomerReviewResult> {
  requireProfileScanner(actor);
  if (command.operation === 'handoff' && !profileEnabledForScanner(ctx, 'prompts', actor))
    throw changed();
  const epochs = scanEpochsOf(actor);
  if (
    actor.mode !== 'test' ||
    actor.principal !== 'scanner' ||
    !epochs?.scanner ||
    !epochs.session ||
    epochs.staff?.oneAct
  )
    throw changed();
  const [attempt, digest] = await Promise.all([
    viewAttempt(ctx.env.DB, actor, id),
    profileActorDigest(actor),
  ]);
  if (!attempt || digest !== attempt.actorDigest) throw changed();
  if (
    attempt.state === 'closed' &&
    command.operation !== 'handoff' &&
    (await priorStop(ctx.env.DB, actor, id))?.operation === command.operation
  )
    return { step: 'stopped' };
  if (
    attempt.expiresAt <= ctx.clock.now() ||
    (attempt.state !== 'waiting' && !(command.operation === 'cancel' && attempt.state === 'ready'))
  )
    throw changed();
  const row = await reviewOf(ctx.env.DB, actor, attempt.passId);
  if (!row || row.requestId !== attempt.requestId) throw changed();
  const source = { id, digest, state: attempt.state };
  if (command.operation !== 'cancel') {
    const step = await checkStep(row, id, attempt.expiresAt, ctx.clock.now());
    if (step.step !== 'review' || step.request.termsDigest !== command.termsDigest) throw changed();
  }
  if (command.operation !== 'handoff') {
    await writeCustomerAction(ctx, actor, row, source, { operation: command.operation });
    return { step: 'stopped' };
  }
  const key = await derivedHmacKey(ctx.env, 'profile-customer-return.v1');
  const data = new TextEncoder().encode(
    JSON.stringify([
      actor.orgId,
      id,
      digest,
      row.requestId,
      row.requestRevision,
      command.termsDigest,
    ]),
  );
  const locator = toBase64Url(new Uint8Array(await crypto.subtle.sign('HMAC', key, data)));
  const hash = await sha256Hex(locator);
  const prior = await returnState(ctx.env.DB, actor, id);
  if (!prior)
    try {
      await writeCustomerAction(ctx, actor, row, source, { operation: 'handoff', hash });
    } catch (error) {
      if (classifyD1Error(error)?.kind !== 'unique') throw error;
      if ((await returnState(ctx.env.DB, actor, id))?.locatorHash !== hash) throw changed();
    }
  else if (prior.locatorHash !== hash || prior.revision !== row.requestRevision) throw changed();
  return { step: 'private', locator, expiresAt: attempt.expiresAt };
}
