import type { z } from 'zod';
import type { ScanApprovalSchema } from '../../../shared/contracts/scan.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './guard.ts';
import { namedDayCountsStatement } from './repo-pin-tag.ts';
import { approverStatement, managerRosterStatement } from './repo-staff.ts';
import {
  ANY_MANAGER,
  type PinReservationGuard,
  pinStaffFromResult,
  pinStaffListFromResult,
  preparePinReservation,
  type VerifiedPinSnapshot,
} from './staff-pin.ts';
import { assertNamedDayRows, countNamedMiss, dayWindowOf } from './staff-pin-day.ts';
import { staffScope } from './staff-usable.ts';

/**
 * A PIN stays the approval; a `{requestId}` becomes a redemption of that approved help request; an
 * `{approveAs}` is the named person's tap-less approval (D29), only where `approveAs` is allowed (an
 * act: an undo is Manager-level, so it never is).
 */
export function approvalOf<A extends object>(
  approval: A | undefined,
  allow: { approveAs?: boolean } = {},
): {
  approval: Extract<A, { pin: string }> | undefined;
  redeem: string | undefined;
  approveAs: string | undefined;
  override: string | undefined;
} {
  const none = {
    approval: undefined,
    redeem: undefined,
    approveAs: undefined,
    override: undefined,
  };
  if (!approval) return none;
  if ('pin' in approval) return { ...none, approval: approval as Extract<A, { pin: string }> };
  if ('requestId' in approval && typeof approval.requestId === 'string')
    return { ...none, redeem: approval.requestId };
  if ('overrideId' in approval && typeof approval.overrideId === 'string')
    return { ...none, override: approval.overrideId };
  if (allow.approveAs && 'approveAs' in approval && typeof approval.approveAs === 'string')
    return { ...none, approveAs: approval.approveAs };
  throw new AppError('APPROVE_AS_NOT_ALLOWED', 403, 'Approve as is off here. Enter a PIN.');
}

/**
 * A Manager's PIN for one action (SA 2.7). Verified here and stored nowhere: the scan row keeps
 * only `approved_by`. A PIN that is right but belongs to a Door or Desk person is a plain miss.
 */
export async function verifyApproval(
  ctx: ServiceContext,
  actor: ScanActor,
  approval: z.infer<typeof ScanApprovalSchema>,
  guard: PinReservationGuard,
): Promise<VerifiedPinSnapshot | null> {
  if (!guard) throw new Error('PIN approval requires an authority guard');
  const db = ctx.env.DB;
  const { staffId, pin } = approval;
  const orgId = actor.orgId;
  // The PIN is tested against every manager: that count sets what an attempt costs.
  const testedManagers = staffId
    ? 1
    : (await managerRosterStatement(db, orgId, staffScope(actor.mode, actor.scanner?.id)).all())
        .results.length;
  const reservation = preparePinReservation(
    ctx,
    {
      scannerId: actor.scanner?.id ?? actor.actorKey,
      orgId,
      staffId: staffId ?? ANY_MANAGER,
      testedManagers,
    },
    guard,
  );
  const scannerId = actor.scanner?.id ?? actor.actorKey;
  // Only a name that exists is counted, so made-up names cannot fill the counters.
  let known = false;
  try {
    // The named day counters are read in the same batch (no extra trip); a spent day refuses before the PIN is checked.
    const day = staffId
      ? [namedDayCountsStatement(db, staffId, scannerId, dayWindowOf(ctx.clock.now()), actor.mode)]
      : [];
    const all = await db.batch([
      approverStatement(db, orgId, staffId, staffScope(actor.mode, actor.scanner?.id)),
      ...reservation.stmts,
      ...day,
    ]);
    const results = all.slice(0, all.length - day.length);
    known = pinStaffFromResult(results[0]) !== null;
    if (staffId)
      assertNamedDayRows(
        ctx,
        (all.at(-1)?.results ?? []) as { key: string; count: number }[],
        scannerId,
        staffId,
        actor.mode,
      );
    return staffId
      ? await reservation.verify(results.slice(1), pinStaffFromResult(results[0]), pin, true)
      : await reservation.verifyAny(results.slice(1), pinStaffListFromResult(results[0]), pin);
  } catch (error) {
    // A named approval counts against the person's day like a named sign-in does.
    if (staffId && known)
      await countNamedMiss(ctx, { orgId, scannerId, staffId, mode: actor.mode }, error);
    throw error;
  } finally {
    await reservation.refund();
  }
}
