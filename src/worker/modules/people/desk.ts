import { ProfileSharingPolicySchema } from '../../../shared/contracts/profile-sharing.ts';
import type { DeskOpen } from '../../../shared/contracts/scan-profile-desk.ts';
import { ConflictError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { KioskDeskOpen } from '../kiosk/profile-desk-types.ts';
import type { ScanActor } from '../scan/actor.ts';
import { narrowForCandidates } from '../scan/admits.ts';
import { credentialTombstoneRefsForInput } from '../scan/credential-input.ts';
import { assertPickAllowed } from '../scan/pick-lookup.ts';
import { profileActorDigest } from '../scan/profile-checks.ts';
import { reviewOf } from '../scan/repo-profile-checks.ts';
import { profileOverrideAuthority, profileOverrideHandoff } from '../scan/repo-profile-override.ts';
import { findCandidates } from '../scan/resolve-candidates.ts';
import { evaluate } from '../scan/resolve-evaluate.ts';
import { requireDeskActor } from './desk-challenge.ts';
import { profileEnabledForScanner } from './profile-rollout.ts';
import { deskPermission, kioskDeskHandoff } from './repo-desk-challenge.ts';
import { deskProofForDevice, existingDeskCase, insertDeskCase } from './repo-desk-open.ts';
import { hasCard } from './repo-exceptions.ts';
import { staffStopHandoffOf } from './repo-profile-stop.ts';

const unavailable = () =>
  new NotFoundError('This desk handoff is unavailable.', 'PROFILE_DESK_UNAVAILABLE');
export async function openDeskCase(
  ctx: ServiceContext,
  actor: ScanActor,
  input: DeskOpen,
  kiosk?: KioskDeskOpen,
) {
  requireDeskActor(actor, kiosk?.handoff);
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
  const priorCase =
    proof.consumedAt !== null
      ? await existingDeskCase(ctx.env.DB, actor, proof, input.idempotencyKey, digest, now)
      : null;
  if (proof.consumedAt !== null && !priorCase) throw unavailable();
  const kioskLink = await kioskDeskHandoff(ctx.env.DB, actor, input.challengeId);
  if ((kioskLink?.attemptId ?? null) !== (kiosk?.handoff.attempt.id ?? null)) throw unavailable();
  if (kiosk) {
    const { attempt } = kiosk.handoff;
    const tap = kiosk.presentation;
    if (
      input.approval ||
      kioskLink?.passId !== attempt.passId ||
      proof.passId !== attempt.passId ||
      proof.requestId !== attempt.requestId ||
      proof.relationshipId !== attempt.relationshipId ||
      proof.relationshipGeneration !== attempt.relationshipGeneration ||
      proof.actionId !== attempt.actionId ||
      proof.admissionOperationKey !== attempt.operationKey ||
      (tap &&
        (tap.passId !== attempt.passId ||
          tap.relationshipId !== attempt.relationshipId ||
          tap.relationshipGeneration !== attempt.relationshipGeneration ||
          tap.actionId !== attempt.actionId ||
          tap.operationKey !== input.idempotencyKey ||
          tap.ownerGeneration !== proof.ownerGeneration ||
          tap.credentialGeneration !== proof.credentialGeneration ||
          tap.lifecycleGeneration !== proof.lifecycleGeneration ||
          tap.policyEpoch !== proof.policyEpoch))
    )
      throw unavailable();
  }
  const manager = input.approval
    ? await profileOverrideAuthority(
        ctx.env.DB,
        actor,
        input.approval.overrideId,
        priorCase?.caseId ?? null,
      )
    : null;
  const handoff = await profileOverrideHandoff(ctx.env.DB, actor, input.challengeId);
  if ((handoff?.overrideId ?? null) !== (input.approval?.overrideId ?? null)) throw unavailable();
  if (
    input.approval &&
    (!manager ||
      manager.expiresAt <= now ||
      proof.createdAt < manager.grantedAt ||
      manager.passId !== proof.passId ||
      manager.requestId !== proof.requestId)
  )
    throw unavailable();
  const staffStop = handoff
    ? await staffStopHandoffOf(ctx.env.DB, actor.orgId, actor.mode, input.challengeId, now)
    : null;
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
    (row.checkRevision ?? 0) !== proof.checkRevision ||
    (row.suppressed !== 1 && !kiosk?.stop && !staffStop) ||
    row.profileRevision !== proof.profileRevision ||
    row.recoveryEpoch !== proof.recoveryEpoch ||
    row.actorUserId !== proof.actorUserId
  )
    throw unavailable();
  if (kiosk?.presentation && kiosk.presentation.subjectId !== row.subjectId) throw unavailable();
  const scanInput = { passId: proof.passId, method: 'manual' as const };
  if (!kiosk) assertPickAllowed(actor, scanInput);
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
  const prompts = profileEnabledForScanner(ctx, 'prompts', actor);
  const choices: ('reset' | 'skip' | 'card')[] =
    prompts && permission.mayReset && (!manager || manager.mayReset) ? ['reset'] : [];
  const policy = ProfileSharingPolicySchema.parse(JSON.parse(row.terms));
  if (
    permission.maySkip &&
    (!manager || manager.maySkip) &&
    policy.deskSkip?.allowed &&
    policy.deskSkip.notAfter > now
  )
    choices.push('skip');
  if (
    (!manager || (manager.sourceKind === 'local' && manager.mayCard)) &&
    permission.mayCard &&
    prompts &&
    profileEnabledForScanner(ctx, 'views', actor) &&
    actor.role === 'manager' &&
    policy.cardOnly &&
    policy.cardOnly.notAfter > now &&
    (row.suppressed === 1 || !!staffStop) &&
    (await hasCard(ctx.env.DB, actor, row))
  )
    choices.push('card');
  if (priorCase) return { ...priorCase, choices };
  const caseId = ctx.ids.id();
  const presentationId = ctx.ids.id();
  const expiresAt = Math.min(
    proof.expiresAt,
    manager?.expiresAt ?? Infinity,
    kiosk?.handoff.manager.expiresAt ?? Infinity,
    kiosk?.presentation?.expiresAt ?? Infinity,
    now + 300_000,
  );
  try {
    await insertDeskCase(ctx, actor, evaluated.found, row, proof, permission, {
      caseId,
      presentationId,
      challengeId: input.challengeId,
      operationKey: input.idempotencyKey,
      actorDigest: digest,
      expiresAt,
      manager,
      kiosk,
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
