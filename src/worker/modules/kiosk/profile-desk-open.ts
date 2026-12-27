import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { openDeskCase } from '../people/desk.ts';
import { kioskDeskHandoff } from '../people/repo-desk-challenge.ts';
import { stopHandoffOf } from '../people/repo-profile-stop.ts';
import type { ScanActor } from '../scan/actor.ts';
import { kioskDeskScope } from './profile-desk-challenge.ts';
import { readKioskPresentation } from './profile-presentations.ts';

export async function openKioskDeskCase(
  ctx: ServiceContext,
  actor: ScanActor,
  input: { challengeId: string; idempotencyKey: string; presentation: string },
) {
  const handoff = await kioskDeskHandoff(ctx.env.DB, actor, input.challengeId);
  if (!handoff)
    throw new NotFoundError('This desk handoff is unavailable.', 'PROFILE_DESK_UNAVAILABLE');
  const scope = await kioskDeskScope(ctx, actor, handoff.attemptId);
  const presentation = await readKioskPresentation(ctx, actor, input.presentation);
  const stop =
    scope.review.suppressed !== 1
      ? await stopHandoffOf(ctx.env.DB, actor.orgId, actor.mode, input.challengeId, ctx.clock.now())
      : null;
  if (scope.review.suppressed !== 1 && (!stop || stop.attemptId !== scope.attempt.id))
    throw new NotFoundError('This desk handoff is unavailable.', 'PROFILE_DESK_UNAVAILABLE');
  return openDeskCase(
    ctx,
    actor,
    { challengeId: input.challengeId, idempotencyKey: input.idempotencyKey },
    { handoff: scope, presentation, ...(stop ? { stop } : {}) },
  );
}
