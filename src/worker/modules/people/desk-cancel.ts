import type { z } from 'zod';
import type {
  DeskCancelSchema,
  DeskChallengeCancelSchema,
} from '../../../shared/contracts/scan-profile-desk.ts';
import { NotFoundError, ValidationError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { KioskManagerProof } from '../kiosk/profile-manager-proof.ts';
import type { ScanActor } from '../scan/actor.ts';
import { profileActorDigest } from '../scan/profile-checks.ts';
import { requireDeskActor } from './desk-challenge.ts';
import { cancelDeskCaseWrite, deskCancelReceipt, deskCaseForCancel } from './repo-desk-cancel.ts';
import { cancelChallengeWrite, challengeForCancel, deskPermission } from './repo-desk-challenge.ts';

const missing = () =>
  new NotFoundError('This desk case is unavailable.', 'PROFILE_DESK_UNAVAILABLE');
export async function cancelDeskCase(
  ctx: ServiceContext,
  actor: ScanActor,
  input: z.infer<typeof DeskCancelSchema>,
  kiosk?: KioskManagerProof,
) {
  requireDeskActor(actor, kiosk ? { manager: kiosk } : undefined);
  const permission = await deskPermission(ctx.env.DB, actor);
  if (!permission?.mayOpen) throw missing();
  const actorDigest = await profileActorDigest(actor);
  const digest = await sha256Hex(
    JSON.stringify([
      'desk-cancel',
      input.caseId,
      input.presentationId,
      input.expectedRevision,
      actorDigest,
    ]),
  );
  const prior = await deskCancelReceipt(ctx.env.DB, actor, input.idempotencyKey);
  if (prior) {
    if (prior.requestDigest !== digest || prior.caseId !== input.caseId)
      throw new ValidationError(
        'The operation key was already used.',
        [],
        'IDEMPOTENCY_KEY_REUSED',
      );
    return { caseId: prior.caseId, state: 'cancelled' as const, revision: prior.revision };
  }
  const row = await deskCaseForCancel(
    ctx.env.DB,
    actor,
    input.caseId,
    input.presentationId,
    actorDigest,
  );
  if (!row || row.revision !== input.expectedRevision) throw missing();
  return cancelDeskCaseWrite(ctx, actor, permission, {
    passId: row.passId,
    caseId: input.caseId,
    presentationId: input.presentationId,
    revision: row.revision,
    operationKey: input.idempotencyKey,
    requestDigest: digest,
    actorDigest,
    kiosk,
  });
}

export async function cancelDeskChallenge(
  ctx: ServiceContext,
  actor: ScanActor,
  input: z.infer<typeof DeskChallengeCancelSchema>,
  kiosk?: KioskManagerProof,
) {
  requireDeskActor(actor, kiosk ? { manager: kiosk } : undefined);
  const permission = await deskPermission(ctx.env.DB, actor);
  if (!permission?.mayOpen) throw missing();
  const actorDigest = await profileActorDigest(actor);
  const row = await challengeForCancel(ctx.env.DB, actor, input.challengeId);
  if (!row || row.actorDigest !== actorDigest) throw missing();
  if (row.cancelledAt !== null) {
    if (row.cancelKey !== input.idempotencyKey) throw missing();
    return { cancelled: true as const };
  }
  await cancelChallengeWrite(
    ctx,
    actor,
    permission,
    row.passId,
    input.challengeId,
    input.idempotencyKey,
    actorDigest,
    kiosk,
  );
  return { cancelled: true as const };
}
