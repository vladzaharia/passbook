import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { profileEnabledForScanner } from '../people/profile-rollout.ts';
import { deskPermission } from '../people/repo-desk-challenge.ts';
import { kioskResetOriginOf } from '../people/repo-kiosk-reset-origin.ts';
import { stopCaseOf } from '../people/repo-profile-stop.ts';
import type { ScanActor } from './actor.ts';
import { readPresentation } from './presentation-proof.ts';
import { requireResetStaff } from './profile-reset-prepare.ts';
import { profileActorDigest } from './profile-scanner.ts';
import { reviewOf } from './repo-profile-checks.ts';
import { resetFields, resetReview } from './repo-profile-reset.ts';
import {
  insertResetTarget,
  resetCandidates,
  resetTargetByOperation,
} from './repo-profile-reset-target.ts';

const changed = () => new ConflictError('Start a new staffed review.', 'PROFILE_RESET_UNAVAILABLE');
/** Bind one approved kiosk reset to a new same-site staffed presentation. */
export async function bindResetTarget(
  ctx: ServiceContext,
  actor: ScanActor,
  input: { presentation: string; actionId: string; idempotencyKey: string },
) {
  if (!profileEnabledForScanner(ctx, 'views', actor)) throw changed();
  const { device, staff } = requireResetStaff(actor);
  const now = ctx.clock.now();
  const proof = await readPresentation(ctx, actor, input.presentation);
  const digest = await profileActorDigest(actor);
  const permission = await deskPermission(ctx.env.DB, actor);
  if (!permission?.mayOpen || !permission.mayReset) throw changed();
  if (proof.operationKey !== input.idempotencyKey || proof.actionId !== input.actionId)
    throw changed();
  const prior = await resetTargetByOperation(ctx.env.DB, actor, input.idempotencyKey);
  if (prior) {
    if (
      prior.state !== 'open' ||
      prior.expiresAt <= now ||
      prior.presentationId !== proof.id ||
      prior.actorDigest !== digest ||
      prior.staffAuthEpoch !== staff.auth ||
      prior.permissionRevision !== permission.revision
    )
      throw changed();
    return { invitationId: prior.invitationId, actionId: prior.actionId };
  }
  const candidates = await resetCandidates(ctx.env.DB, actor, proof, now);
  if (candidates.length !== 1) throw changed();
  const id = candidates[0]?.id;
  if (!id) throw changed();
  const [reset, row, origin] = await Promise.all([
    resetReview(ctx.env.DB, actor, id),
    reviewOf(ctx.env.DB, actor, proof.passId),
    kioskResetOriginOf(ctx.env.DB, actor.orgId, actor.mode, id, now),
  ]);
  if (
    !reset ||
    !row ||
    !origin ||
    reset.state !== 'approved' ||
    reset.expiresAt <= now ||
    reset.viewId ||
    reset.passId !== proof.passId ||
    reset.requestId !== row.requestId ||
    reset.sessionId !== device.sessionId ||
    (proof.actionId !== 'auto' && reset.actionId !== proof.actionId) ||
    row.relationshipId !== proof.relationshipId ||
    row.relationshipGeneration !== proof.relationshipGeneration ||
    row.subjectId !== proof.subjectId ||
    row.policyEpoch !== proof.policyEpoch
  )
    throw changed();
  const stop = row.suppressed !== 1 ? await stopCaseOf(ctx.env.DB, actor, reset.caseId, now) : null;
  if (row.suppressed !== 1 && !stop) throw changed();
  const fields = await resetFields(ctx.env.DB, actor, reset.approvalId);
  const target = {
    id: ctx.ids.id(),
    passId: proof.passId,
    invitationId: id,
    presentationId: proof.id,
    scannerId: device.scannerId,
    sessionId: device.sessionId,
    staffId: staff.id,
    staffAuthEpoch: staff.auth,
    permissionRevision: permission.revision,
    actorDigest: digest,
    actionId: reset.actionId,
    sourceActionId: proof.actionId,
    operationKey: proof.operationKey,
    expiresAt: Math.min(proof.expiresAt, reset.expiresAt, origin.expiresAt),
    state: 'open' as const,
  };
  if (target.expiresAt <= now) throw changed();
  await insertResetTarget(ctx, actor, target, proof, origin, row, reset, fields, stop ?? undefined);
  return { invitationId: id, actionId: reset.actionId };
}
