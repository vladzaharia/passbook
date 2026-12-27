import type { z } from 'zod';
import type {
  DeskCancelSchema,
  DeskChallengeCancelSchema,
} from '../../../shared/contracts/scan-profile-desk.ts';
import { first } from '../../platform/db.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { cancelDeskCase, cancelDeskChallenge } from '../people/desk-cancel.ts';
import { kioskDeskHandoff } from '../people/repo-desk-challenge.ts';
import type { ScanActor } from '../scan/actor.ts';
import { presentationDevice } from '../scan/presentation-device.ts';

const missing = () =>
  new NotFoundError('This desk case is unavailable.', 'PROFILE_DESK_UNAVAILABLE');
export async function cancelKioskDeskChallenge(
  ctx: ServiceContext,
  actor: ScanActor,
  input: z.infer<typeof DeskChallengeCancelSchema>,
) {
  const manager = (await presentationDevice(ctx, actor, 'kiosk', true)).manager;
  if (!manager) throw missing();
  if (!(await kioskDeskHandoff(ctx.env.DB, actor, input.challengeId))) throw missing();
  return cancelDeskChallenge(ctx, actor, input, manager);
}
export async function cancelKioskDeskCase(
  ctx: ServiceContext,
  actor: ScanActor,
  input: z.infer<typeof DeskCancelSchema>,
) {
  const manager = (await presentationDevice(ctx, actor, 'kiosk', true)).manager;
  if (!manager) throw missing();
  const marker = await first(
    ctx.env.DB,
    'SELECT case_id FROM kiosk_profile_desk_cases WHERE org_id=? AND mode=? AND case_id=?',
    [actor.orgId, actor.mode, input.caseId],
  );
  if (!marker) throw missing();
  return cancelDeskCase(ctx, actor, input, manager);
}
