import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/actor.ts';
import { presentationDevice, readReservation } from '../scan/presentation-device.ts';
import { kioskDeskScope } from './profile-desk-challenge.ts';
import { attendedCase } from './repo-profile-desk-cases.ts';

const missing = () =>
  new NotFoundError('This desk case is unavailable.', 'PROFILE_DESK_UNAVAILABLE');

/** Reopens only the exact H1 case created by this manager's consumed K1 reservation. */
export async function kioskDeskCase(
  ctx: ServiceContext,
  actor: ScanActor,
  caseId: string,
  state: 'open' | 'resolved' = 'open',
) {
  const marker = await attendedCase(ctx.env.DB, actor, caseId, state, ctx.clock.now());
  if (!marker) throw missing();
  const handoff = await kioskDeskScope(ctx, actor, marker.attemptId);
  const device = await presentationDevice(ctx, actor, 'kiosk');
  const reservation = await readReservation(ctx, actor, device, marker.operationKey);
  if (
    !device.manager ||
    !reservation ||
    reservation.state !== 'used' ||
    reservation.id !== marker.reservationId ||
    reservation.passId !== marker.passId ||
    reservation.expiresAt <= ctx.clock.now()
  )
    throw missing();
  return { handoff, presentation: { ...reservation, manager: device.manager } };
}
