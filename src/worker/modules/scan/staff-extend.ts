import { STAFF_EXTEND_WINDOW_MS } from '../../../shared/contracts/scan-help.ts';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { AppError, ConflictError, ForbiddenError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './guard.ts';
import { confirmStaff } from './repo-device-staff.ts';
import { getStaff } from './repo-staff.ts';
import {
  bindingEnd,
  bindingExpired,
  STAFF_EXTEND_BY_MS,
  STAFF_HARD_MAX_MS,
} from './staff-binding.ts';
import { requireSignIn, staffSession, verifyNamedPin } from './staff-session.ts';

const notBound = () => new ForbiddenError('Sign in to extend your shift.', 'STAFF_NOT_BOUND');

/**
 * `POST /scan/staff/extend`: in the last 10 minutes of a binding, the bound person's own PIN adds an
 * hour, up to 14 hours after sign-in, and counts as a fresh PIN.
 */
export async function extendStaff(
  ctx: ServiceContext,
  actor: ScanActor,
  pin: string,
): Promise<ScanSession> {
  const scanner = requireSignIn(actor);
  const now = ctx.clock.now();
  if (!scanner.staffId || bindingExpired(scanner, now)) throw notBound();
  const end = bindingEnd(scanner);
  const cap = (scanner.staffSince ?? 0) + STAFF_HARD_MAX_MS;
  if (end - now > STAFF_EXTEND_WINDOW_MS)
    throw new AppError('STAFF_EXTEND_NOT_YET', 409, 'Extend opens in the last 10 minutes.');
  if (end >= cap)
    throw new AppError('STAFF_EXTEND_LIMIT', 409, 'This shift is at its longest. Sign in again.');
  const staff = await getStaff(ctx.env.DB, scanner.orgId, scanner.staffId, scanner.mode);
  if (!staff || staff.disabledAt !== null) throw notBound();
  await verifyNamedPin(ctx, scanner, staff, staff.id, pin);
  if (
    !(await confirmStaff(
      ctx,
      scanner,
      { id: staff.id, authEpoch: staff.authEpoch ?? 0 },
      Math.min(end + STAFF_EXTEND_BY_MS, cap),
    ))
  )
    throw new ConflictError('The sign-in changed. Try again.', 'SCAN_STAFF_CHANGED');
  return staffSession(ctx, actor);
}
