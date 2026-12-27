import type { DeskResolve } from '../../../shared/contracts/scan-profile-desk.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { resolveDeskCase } from '../people/desk-resolve.ts';
import { stopOpenCaseOf } from '../people/repo-profile-stop.ts';
import type { ScanActor } from '../scan/actor.ts';
import { kioskDeskCase } from './profile-desk-case.ts';

export async function resolveKioskDeskCase(
  ctx: ServiceContext,
  actor: ScanActor,
  input: DeskResolve,
) {
  const kiosk = await kioskDeskCase(ctx, actor, input.caseId);
  const stop =
    kiosk.handoff.review.suppressed !== 1
      ? await stopOpenCaseOf(ctx.env.DB, actor, input.caseId, ctx.clock.now())
      : null;
  if (kiosk.handoff.review.suppressed !== 1 && !stop)
    throw new NotFoundError('This desk case is unavailable.', 'PROFILE_DESK_UNAVAILABLE');
  return resolveDeskCase(ctx, actor, input, { ...kiosk, ...(stop ? { stop } : {}) });
}
