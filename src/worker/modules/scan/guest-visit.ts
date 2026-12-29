import type { GuestVisit } from '../../../shared/contracts/scan-guest-visit.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { AppError, ConflictError, ForbiddenError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './actor.ts';
import { policyActor } from './dto.ts';
import { profileViewer } from './profile-scanner.ts';
import {
  type GuestDesk,
  guestDeskCheck,
  guestMovementCheck,
  guestVisits,
  previousMovement,
  writeGuestMovement,
} from './repo-guest-visit.ts';
import { refundOverride, reserveOverride } from './repo-override-cap.ts';
import { scanPolicy } from './rules.ts';
import { scanWriteGrant } from './scan-write-grant.ts';
import { scannerRefusal } from './scanner-credential-lost.ts';

function guestDesk(actor: ScanActor): GuestDesk {
  const event = actor.event ?? (actor.events?.length === 1 ? actor.events[0]?.event : null);
  const staff = profileViewer(actor);
  if (
    !staff ||
    !actor.scanner ||
    !actor.scanningSession ||
    !event?.unitAdmission ||
    actor.entryTemplateIds?.length ||
    !scanPolicy(policyActor(actor), { kind: 'mark_out' }).allow
  )
    throw new ForbiddenError();
  return {
    scope: event.id,
    scanner: actor.scanner.id,
    session: actor.scanningSession.id,
    staff: staff.id,
  };
}

export async function includedGuests(ctx: ServiceContext, actor: ScanActor, passId: string) {
  const guests = await guestVisits(ctx.env.DB, actor, guestDesk(actor), passId, ctx.clock.now());
  return actor.settings.direction === 'out'
    ? guests.map((v) => ({ ...v, canReturn: false }))
    : guests;
}

export async function moveGuest(ctx: ServiceContext, actor: ScanActor, move: GuestVisit) {
  const desk = guestDesk(actor);
  if (move.direction === 'in' && actor.settings.direction === 'out') throw new ForbiddenError();
  const replay = async () => {
    const prior = await previousMovement(
      ctx.env.DB,
      actor,
      desk,
      move.idempotencyKey,
      ctx.clock.now(),
    );
    if (!prior) return null;
    if (
      prior.unitId !== move.unitId ||
      prior.visitId !== move.visitId ||
      prior.direction !== move.direction
    )
      throw new ConflictError('That request key was used for something else.', 'SCAN_KEY_REUSED');
    return { receiptId: prior.receiptId, replay: true };
  };
  const prior = await replay();
  if (prior) return prior;

  const now = ctx.clock.now();
  const id = ctx.ids.id();
  const grant = scanWriteGrant(ctx, actor, {
    purpose: 'org_mode.scan.check_in',
    now,
    checks: [guestDeskCheck(desk), guestMovementCheck(desk, move, now)],
    tables: ['admission_guest_movements'],
    codes: { stale: 'ADMISSION_CHANGED' },
  });
  writeGuestMovement(grant, desk, move, id, now);
  const slot = move.direction === 'out' ? await reserveOverride(ctx, actor) : undefined;
  try {
    await grant.commit();
    return { receiptId: id, replay: false };
  } catch (error) {
    await refundOverride(ctx, slot);
    const failure = classifyD1Error(error, { triggers: true });
    if (
      (error instanceof AppError && error.code === 'ADMISSION_CHANGED') ||
      (failure?.kind === 'unique' && failure.detail.startsWith('admission_guest_movements.')) ||
      (failure?.kind === 'trigger' && failure.detail === 'included guest visit changed')
    ) {
      const winner = await replay();
      if (winner) return winner;
      throw new ConflictError('Review this guest visit again.', 'ADMISSION_CHANGED');
    }
    throw await scannerRefusal(ctx, actor, error);
  }
}
