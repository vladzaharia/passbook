import { first } from '../../platform/db.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/actor.ts';
import { presentationDevice, readReservation } from '../scan/presentation-device.ts';
import { kioskDeskScope } from './profile-desk-challenge.ts';

const missing = () =>
  new NotFoundError('This desk case is unavailable.', 'PROFILE_DESK_UNAVAILABLE');

/** Reopens only the exact H1 case created by this manager's consumed K1 reservation. */
export async function kioskDeskCase(
  ctx: ServiceContext,
  actor: ScanActor,
  caseId: string,
  state: 'open' | 'resolved' = 'open',
) {
  const marker = await first<{
    attemptId: string;
    reservationId: string;
    operationKey: string;
    passId: string;
  }>(
    ctx.env.DB,
    `SELECT h.attempt_id AS attemptId,k.presentation_id AS reservationId,c.operation_key AS operationKey,c.pass_id AS passId
     FROM kiosk_profile_desk_cases k JOIN kiosk_profile_desk_handoffs h ON h.org_id=k.org_id AND h.mode=k.mode AND h.pass_id=k.pass_id AND h.challenge_id=k.challenge_id
     JOIN profile_desk_cases c ON c.org_id=k.org_id AND c.mode=k.mode AND c.pass_id=k.pass_id AND c.id=k.case_id
     WHERE k.org_id=? AND k.mode=? AND k.case_id=? AND c.scanner_id=? AND c.session_id=? AND c.staff_id=? AND c.state=? AND c.expires_at>?`,
    [
      actor.orgId,
      actor.mode,
      caseId,
      actor.scanner?.id,
      actor.scanningSession?.id,
      actor.staff?.id,
      state,
      ctx.clock.now(),
    ],
  );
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
