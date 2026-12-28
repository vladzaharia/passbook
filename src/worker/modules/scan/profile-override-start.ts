import type { z } from 'zod';
import { ProfileSharingPolicySchema } from '../../../shared/contracts/profile-sharing.ts';
import {
  BADGE_LIMITS,
  type OverrideChallengeSchema,
} from '../../../shared/contracts/scan-badges.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { deskPermission } from '../people/repo-desk-challenge.ts';
import type { ScanActor } from './actor.ts';
import { overrideNotAccepted } from './override-errors.ts';
import { profileActorDigest, requireProfileScanner } from './profile-scanner.ts';
import { reviewOf } from './repo-profile-checks.ts';
import {
  insertProfileOverride,
  profileOverrideAttempt,
  profileOverrideByKey,
} from './repo-profile-override.ts';
import { staffStopOf } from './repo-profile-staff-stop.ts';

type OverrideChallenge = z.infer<typeof OverrideChallengeSchema>;

/** Opens a badge/PIN review for one existing private attempt, without revealing its customer. */
export async function startProfileOverride(
  ctx: ServiceContext,
  actor: ScanActor,
  input: { attemptId: string; idempotencyKey: string },
): Promise<OverrideChallenge> {
  requireProfileScanner(actor);
  if (actor.mode !== 'test' || !actor.staff || actor.staff.pinResetRequired)
    throw overrideNotAccepted();
  const now = ctx.clock.now();
  const [attempt, permission, digest] = await Promise.all([
    profileOverrideAttempt(ctx.env.DB, actor, input.attemptId),
    deskPermission(ctx.env.DB, actor),
    profileActorDigest(actor),
  ]);
  if (
    !attempt ||
    !['code', 'local'].includes(attempt.sourceKind) ||
    !permission?.mayOpen ||
    attempt.actorDigest !== digest ||
    attempt.expiresAt <= now ||
    !['waiting', 'closed'].includes(attempt.state)
  )
    throw overrideNotAccepted();
  const row = await reviewOf(ctx.env.DB, actor, attempt.passId);
  const stop = row?.suppressed !== 1 && !!(await staffStopOf(ctx.env.DB, actor, attempt.id, now));
  if (
    !row ||
    row.requestId !== attempt.requestId ||
    row.relationshipId !== attempt.relationshipId ||
    row.relationshipGeneration !== attempt.relationshipGeneration ||
    row.policyEpoch !== attempt.policyEpoch ||
    row.ownerGeneration !== attempt.ownerGeneration ||
    row.credentialGeneration !== attempt.credentialGeneration ||
    row.lifecycleGeneration !== attempt.lifecycleGeneration ||
    (row.suppressed !== 1 && !stop)
  )
    throw overrideNotAccepted();
  const policy = ProfileSharingPolicySchema.parse(JSON.parse(row.terms));
  const actions = [
    'reset',
    ...(attempt.sourceKind === 'local' &&
    permission.mayCard &&
    policy.cardOnly &&
    policy.cardOnly.notAfter > now
      ? ['card']
      : []),
    ...(policy.deskSkip?.allowed && policy.deskSkip.notAfter > now ? ['skip'] : []),
  ];
  const expiresAt = Math.min(attempt.expiresAt, now + BADGE_LIMITS.overrideChallengeMs);
  const summary = {
    action: 'one pass review',
    profileActionId: attempt.actionId,
    amount: null,
    max: null,
    reason: null,
    holder: null,
    device: actor.name,
  };
  const scope = [
    attempt.id,
    attempt.sourceKind,
    attempt.sourceId,
    attempt.sourceActionId,
    attempt.passId,
    attempt.requestId,
    attempt.relationshipId,
    attempt.relationshipGeneration,
    attempt.policyEpoch,
    attempt.ownerGeneration,
    attempt.credentialGeneration,
    attempt.lifecycleGeneration,
    attempt.actionId,
    row.requestRevision,
    row.checkRevision ?? 0,
    permission.revision,
    digest,
    actions,
    input.idempotencyKey,
  ];
  const requestHash = await sha256Hex(JSON.stringify(['profile-review-request-v1', scope]));
  const bindingHash = await sha256Hex(JSON.stringify(['profile-review-binding-v1', scope]));
  const summaryHash = await sha256Hex(
    JSON.stringify(['profile-review-summary-v1', requestHash, summary]),
  );
  const prior = await profileOverrideByKey(ctx.env.DB, actor, input.idempotencyKey);
  if (prior) {
    if (prior.state !== 'open' || prior.expiresAt <= now || prior.requestHash !== requestHash)
      throw overrideNotAccepted();
    return { challenge: prior.id, summary, expiresAt: prior.expiresAt };
  }
  const id = ctx.ids.token();
  try {
    await insertProfileOverride(ctx, actor, row, attempt, {
      id,
      key: input.idempotencyKey,
      expiresAt,
      permissionRevision: permission.revision,
      staffStop: stop,
      actions: JSON.stringify(actions),
      requestHash,
      bindingHash,
      summaryHash,
      summary: JSON.stringify(summary),
    });
  } catch (error) {
    const winner = await profileOverrideByKey(ctx.env.DB, actor, input.idempotencyKey);
    if (
      winner?.state !== 'open' ||
      winner.expiresAt <= ctx.clock.now() ||
      winner.requestHash !== requestHash
    )
      throw error;
    return { challenge: winner.id, summary, expiresAt: winner.expiresAt };
  }
  return { challenge: id, summary, expiresAt };
}
