import { ProfileSharingPolicySchema } from '../../../shared/contracts/profile-sharing.ts';
import type { DeskResolve } from '../../../shared/contracts/scan-profile-desk.ts';
import { NotFoundError, ValidationError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { KioskDeskOpen } from '../kiosk/profile-desk-types.ts';
import type { ScanActor } from '../scan/actor.ts';
import { narrowForCandidates } from '../scan/admits.ts';
import { credentialTombstoneRefsForInput } from '../scan/credential-input.ts';
import { assertPickAllowed } from '../scan/pick-lookup.ts';
import { profileActorDigest } from '../scan/profile-checks.ts';
import { reviewOf } from '../scan/repo-profile-checks.ts';
import { profileManagerCase, profileOverrideAuthority } from '../scan/repo-profile-override.ts';
import { findCandidates } from '../scan/resolve-candidates.ts';
import { evaluate } from '../scan/resolve-evaluate.ts';
import { requireDeskActor } from './desk-challenge.ts';
import { profileEnabledForScanner } from './profile-rollout.ts';
import { deskPermission } from './repo-desk-challenge.ts';
import { deskProofForDevice, existingDeskCase } from './repo-desk-open.ts';
import { resolveDeskWrite } from './repo-desk-resolve.ts';
import { priorDeskResolution, resolveCaseOf } from './repo-desk-resolve-read.ts';
import { staffStopCaseOf } from './repo-profile-stop.ts';

const missing = () =>
  new NotFoundError('This desk case is unavailable.', 'PROFILE_DESK_UNAVAILABLE');
export async function resolveDeskCase(
  ctx: ServiceContext,
  actor: ScanActor,
  input: DeskResolve,
  kiosk?: KioskDeskOpen,
) {
  requireDeskActor(actor, kiosk?.handoff);
  if (input.choice.action === 'reset' && !profileEnabledForScanner(ctx, 'prompts', actor))
    throw missing();
  const now = ctx.clock.now();
  const permission = await deskPermission(ctx.env.DB, actor);
  if (
    !permission?.mayOpen ||
    (input.choice.action === 'reset' ? !permission.mayReset : !permission.maySkip)
  )
    throw missing();
  const digest = await profileActorDigest(actor);
  const requestDigest = await sha256Hex(
    JSON.stringify([
      'desk-resolve',
      input.caseId,
      input.presentationId,
      input.expectedRevision,
      input.choice.action,
      input.choice.reason,
      digest,
    ]),
  );
  const marker = await profileManagerCase(ctx.env.DB, actor, input.caseId);
  const prior = await priorDeskResolution(ctx.env.DB, actor, input.idempotencyKey);
  if (prior) {
    if (marker) throw missing();
    if (
      prior.requestDigest !== requestDigest ||
      prior.caseId !== input.caseId ||
      prior.action !== input.choice.action
    )
      throw new ValidationError(
        'The operation key was already used.',
        [],
        'IDEMPOTENCY_KEY_REUSED',
      );
    if (prior.action === 'reset') {
      if (
        !prior.invitationId ||
        !prior.invitationExpiry ||
        prior.invitationExpiry <= now ||
        !['open', 'approved'].includes(prior.invitationState ?? '')
      )
        return { caseId: prior.caseId, revision: prior.revision, step: 'closed' as const };
      return {
        caseId: prior.caseId,
        revision: prior.revision,
        step: 'reopen' as const,
        invitationId: prior.invitationId,
      };
    }
    if (!prior.continuation || !prior.expiresAt || prior.expiresAt <= now || prior.usedAt !== null)
      return { caseId: prior.caseId, revision: prior.revision, step: 'closed' as const };
    return {
      caseId: prior.caseId,
      revision: prior.revision,
      step: 'continue' as const,
      continuation: prior.continuation,
    };
  }
  const scope = await resolveCaseOf(
    ctx.env.DB,
    actor,
    input.caseId,
    input.presentationId,
    digest,
    now,
  );
  if (
    !scope ||
    scope.revision !== input.expectedRevision ||
    (kiosk &&
      (scope.passId !== kiosk.handoff.attempt.passId ||
        scope.requestId !== kiosk.handoff.attempt.requestId))
  )
    throw missing();
  const manager = marker
    ? await profileOverrideAuthority(ctx.env.DB, actor, marker.overrideId, input.caseId)
    : null;
  if (
    marker &&
    (!manager ||
      manager.expiresAt <= now ||
      manager.passId !== scope.passId ||
      (input.choice.action === 'reset' ? !manager.mayReset : !manager.maySkip))
  )
    throw missing();
  const proof = await deskProofForDevice(ctx.env.DB, actor, scope.challengeId);
  if (
    !proof ||
    proof.id !== scope.proofId ||
    proof.permissionRevision !== permission.revision ||
    proof.actorDigest !== digest ||
    proof.expiresAt <= now
  )
    throw missing();
  const staffStop = marker ? await staffStopCaseOf(ctx.env.DB, actor, input.caseId, now) : null;
  const row = await reviewOf(ctx.env.DB, actor, scope.passId);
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
    throw missing();
  if (!(await existingDeskCase(ctx.env.DB, actor, proof, scope.openKey, digest, now)))
    throw missing();
  const policy = ProfileSharingPolicySchema.parse(JSON.parse(row.terms));
  if (
    input.choice.action === 'skip' &&
    (!policy.deskSkip?.allowed || policy.deskSkip.notAfter <= now)
  )
    throw missing();
  const scanInput = { passId: scope.passId, method: 'manual' as const };
  if (!kiosk) assertPickAllowed(actor, scanInput);
  const refs = await credentialTombstoneRefsForInput(ctx, actor.orgId, actor.mode, scanInput);
  actor = { ...actor, credentialKeysetCommitment: refs.credentialKeysetCommitment };
  if (actor.events)
    actor = narrowForCandidates(actor, await findCandidates(ctx, actor, scanInput, refs), now);
  const evaluated = await evaluate(ctx, actor, scanInput, {}, refs);
  if (
    evaluated.stop ||
    evaluated.found.pass.id !== scope.passId ||
    !evaluated.found.scan.actions.some((a) => a.id === scope.actionId && a.kind === 'check_in')
  )
    throw missing();
  const expiresAt =
    input.choice.action === 'skip' && policy.deskSkip?.allowed
      ? Math.min(
          scope.expiresAt,
          policy.deskSkip.notAfter,
          now + policy.deskSkip.maxDurationSeconds * 1000,
          actor.event?.closesAt ?? scope.expiresAt,
        )
      : scope.expiresAt;
  if (expiresAt <= now) throw missing();
  const eventId = ctx.ids.id();
  const resultId = ctx.ids.id();
  await resolveDeskWrite(ctx, actor, evaluated.found, row, proof, permission, scope, {
    presentationId: input.presentationId,
    eventId,
    resultId,
    key: input.idempotencyKey,
    requestDigest,
    actorDigest: digest,
    action: input.choice.action,
    expiresAt,
    noticeDigest: proof.noticeDigest,
    manager,
    kiosk,
  });
  return input.choice.action === 'skip'
    ? {
        caseId: scope.id,
        revision: scope.revision + 1,
        step: 'continue' as const,
        continuation: resultId,
      }
    : {
        caseId: scope.id,
        revision: scope.revision + 1,
        step: 'reopen' as const,
        invitationId: resultId,
      };
}
