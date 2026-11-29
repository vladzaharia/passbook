import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './guard.ts';
import { helpById, helpStaff } from './repo-help.ts';
import type { ScanRedeem } from './repo-redeem-grant.ts';

export interface RedeemSnapshot {
  approver: { id: string; role: 'desk' | 'manager'; authEpoch: number };
  redeem: Omit<ScanRedeem, 'scanId'>;
}

const invalid = () =>
  new AppError('APPROVAL_GRANT_INVALID', 409, 'This approval expired. Ask again or enter a PIN.');

/**
 * An approved help request this device may spend now: its own, approved and in time, for exactly this
 * request, by a person who still stands. The commit guard re-proves all of it in the scan's batch;
 * this read only names who approved and refuses early.
 */
export async function loadRedeem(
  ctx: ServiceContext,
  actor: ScanActor,
  requestId: string,
  requestHash: string,
  passId: string,
  deskOk: boolean,
): Promise<RedeemSnapshot> {
  const scannerId = actor.scanner?.id;
  const row = scannerId ? await helpById(ctx.env.DB, actor.orgId, actor.mode, requestId) : null;
  if (
    !scannerId ||
    !row ||
    row.requester_scanner_id !== scannerId ||
    row.state !== 'approved' ||
    row.grant_expires_at === null ||
    row.grant_expires_at <= ctx.clock.now() ||
    row.request_hash !== requestHash ||
    row.pass_id !== passId ||
    !row.decided_by_staff_id ||
    row.decided_by_user_id !== null ||
    (row.needs === 'desk' && !deskOk)
  )
    throw invalid();
  const staff = await helpStaff(ctx.env.DB, actor.orgId, row.decided_by_staff_id);
  if (
    !staff ||
    staff.auth_epoch !== row.decided_auth_epoch ||
    (staff.role !== 'manager' && !(row.needs === 'desk' && staff.role === 'desk'))
  )
    throw invalid();
  return {
    approver: {
      id: row.decided_by_staff_id,
      role: staff.role === 'manager' ? 'manager' : 'desk',
      authEpoch: staff.auth_epoch,
    },
    redeem: {
      requestId,
      requesterScannerId: scannerId,
      requestHash,
      passId,
      needs: row.needs,
    },
  };
}
