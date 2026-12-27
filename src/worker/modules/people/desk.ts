import { ProfileSharingPolicySchema } from '../../../shared/contracts/profile-sharing.ts';
import type { DeskOpen } from '../../../shared/contracts/scan-profile-desk.ts';
import { ConflictError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/actor.ts';
import { narrowForCandidates } from '../scan/admits.ts';
import { credentialTombstoneRefsForInput } from '../scan/credential-input.ts';
import { assertPickAllowed } from '../scan/pick-lookup.ts';
import { profileActorDigest } from '../scan/profile-checks.ts';
import { reviewOf } from '../scan/repo-profile-checks.ts';
import { findCandidates } from '../scan/resolve-candidates.ts';
import { evaluate } from '../scan/resolve-evaluate.ts';
import { requireDeskActor } from './desk-challenge.ts';
import { profileEnabledForScanner } from './profile-rollout.ts';
import { deskPermission } from './repo-desk-challenge.ts';
import { deskProofForDevice, existingDeskCase, insertDeskCase } from './repo-desk-open.ts';
import { hasCard } from './repo-exceptions.ts';

const unavailable = () =>
  new NotFoundError('This desk handoff is unavailable.', 'PROFILE_DESK_UNAVAILABLE');
export async function openDeskCase(ctx: ServiceContext, actor: ScanActor, input: DeskOpen) {
  requireDeskActor(actor);
  const now = ctx.clock.now();
  const permission = await deskPermission(ctx.env.DB, actor);
  if (!permission?.mayOpen) throw unavailable();
  const proof = await deskProofForDevice(ctx.env.DB, actor, input.challengeId);
  const digest = await profileActorDigest(actor);
  if (
    !proof ||
    proof.expiresAt <= now ||
    proof.actorDigest !== digest ||
    proof.permissionRevision !== permission.revision
  )
    throw unavailable();
  const row = await reviewOf(ctx.env.DB, actor, proof.passId);
  if (
    !row ||
    row.requestId !== proof.requestId ||
    row.relationshipId !== proof.relationshipId ||
    row.relationshipGeneration !== proof.relationshipGeneration ||
    row.policyEpoch !== proof.policyEpoch ||
    row.ownerGeneration !== proof.ownerGeneration ||
    row.credentialGeneration !== proof.credentialGeneration ||
    row.lifecycleGeneration !== proof.lifecycleGeneration ||
    row.checkRevision !== proof.checkRevision ||
    row.suppressed !== 1 ||
    row.profileRevision !== proof.profileRevision ||
    row.recoveryEpoch !== proof.recoveryEpoch ||
    row.actorUserId !== proof.actorUserId
  )
    throw unavailable();
  const scanInput = { passId: proof.passId, method: 'manual' as const };
  assertPickAllowed(actor, scanInput);
  const refs = await credentialTombstoneRefsForInput(ctx, actor.orgId, actor.mode, scanInput);
  actor = { ...actor, credentialKeysetCommitment: refs.credentialKeysetCommitment };
  if (actor.events)
    actor = narrowForCandidates(actor, await findCandidates(ctx, actor, scanInput, refs), now);
  const evaluated = await evaluate(ctx, actor, scanInput, {}, refs);
  if (
    evaluated.stop ||
    evaluated.found.pass.id !== proof.passId ||
    !evaluated.found.scan.actions.some((a) => a.id === proof.actionId && a.kind === 'check_in')
  )
    throw unavailable();
  const choices: ('reset' | 'skip' | 'card')[] = permission.mayReset ? ['reset'] : [];
  const policy = ProfileSharingPolicySchema.parse(JSON.parse(row.terms));
  if (permission.maySkip && policy.deskSkip?.allowed && policy.deskSkip.notAfter > now)
    choices.push('skip');
  if (
    permission.mayCard &&
    profileEnabledForScanner(ctx, 'prompts', actor) &&
    profileEnabledForScanner(ctx, 'views', actor) &&
    actor.role === 'manager' &&
    policy.cardOnly &&
    policy.cardOnly.notAfter > now &&
    row.suppressed === 1 &&
    (await hasCard(ctx.env.DB, actor, row))
  )
    choices.push('card');
  if (proof.consumedAt !== null) {
    const prior = await existingDeskCase(
      ctx.env.DB,
      actor,
      proof,
      input.idempotencyKey,
      digest,
      now,
    );
    if (!prior) throw unavailable();
    return { ...prior, choices };
  }
  const caseId = ctx.ids.id();
  const presentationId = ctx.ids.id();
  const expiresAt = Math.min(proof.expiresAt, now + 300_000);
  try {
    await insertDeskCase(ctx, actor, evaluated.found, row, proof, permission, {
      caseId,
      presentationId,
      challengeId: input.challengeId,
      operationKey: input.idempotencyKey,
      actorDigest: digest,
      expiresAt,
    });
  } catch (error) {
    if (error instanceof ConflictError) {
      const prior = await existingDeskCase(
        ctx.env.DB,
        actor,
        proof,
        input.idempotencyKey,
        digest,
        ctx.clock.now(),
      );
      if (prior) return { ...prior, choices };
    }
    throw error;
  }
  return { caseId, presentationId, revision: 1, expiresAt, choices };
}
