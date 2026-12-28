import type { KioskDeskOpenInput } from '../../../shared/contracts/scan-kiosk-profile-desk.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { readableUid, tagRef } from '../nfc/tag-ref.ts';
import { openDeskCase } from '../people/desk.ts';
import { kioskDeskHandoff } from '../people/repo-desk-challenge.ts';
import { matchingCard } from '../people/repo-exceptions.ts';
import { stopHandoffOf } from '../people/repo-profile-stop.ts';
import type { ScanActor } from '../scan/actor.ts';
import { kioskDeskScope } from './profile-desk-challenge.ts';
import { readKioskPresentation } from './profile-presentations.ts';

export async function openKioskDeskCase(
  ctx: ServiceContext,
  actor: ScanActor,
  input: KioskDeskOpenInput,
) {
  const handoff = await kioskDeskHandoff(ctx.env.DB, actor, input.challengeId);
  if (!handoff)
    throw new NotFoundError('This desk handoff is unavailable.', 'PROFILE_DESK_UNAVAILABLE');
  const scope = await kioskDeskScope(ctx, actor, handoff.attemptId);
  const stop =
    scope.review.suppressed !== 1
      ? await stopHandoffOf(ctx.env.DB, actor.orgId, actor.mode, input.challengeId, ctx.clock.now())
      : null;
  if (scope.review.suppressed !== 1 && (!stop || stop.attemptId !== scope.attempt.id))
    throw new NotFoundError('This desk handoff is unavailable.', 'PROFILE_DESK_UNAVAILABLE');
  const context = { handoff: scope, ...(stop ? { stop } : {}) };
  const operation = { challengeId: input.challengeId, idempotencyKey: input.idempotencyKey };
  if ('basic' in input) {
    const uid = readableUid(input.basic);
    const basic =
      uid &&
      (await matchingCard(
        ctx.env.DB,
        actor,
        scope.review,
        await tagRef(ctx.env, actor.orgId, 'test', uid),
      ));
    if (!basic)
      throw new NotFoundError('This desk handoff is unavailable.', 'PROFILE_DESK_UNAVAILABLE');
    return openDeskCase(ctx, actor, operation, { ...context, basic });
  }
  const presentation = await readKioskPresentation(ctx, actor, input.presentation);
  return openDeskCase(ctx, actor, operation, { ...context, presentation });
}
