import { meets } from '../../../shared/contracts/assurance.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { readBadgePolicy } from '../settings/badge-settings.ts';
import { minimumFor } from './badge-level.ts';
import type { ScanActor } from './guard.ts';
import { sessionMinimum } from './help-level.ts';
import { helpById, helpStaff } from './repo-help.ts';
import { adminApproverOf } from './repo-redeem-admin.ts';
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
    (row.decided_by_staff_id === null) === (row.decided_by_user_id === null) ||
    (row.needs === 'desk' && !deskOk)
  )
    throw invalid();
  // A request decided at a level the org's `approve` minimum has since passed is no longer good (read uncached).
  if (row.decided_level) {
    const { policy } = await readBadgePolicy(ctx, actor.orgId);
    if (!meets(row.decided_level, minimumFor('networkedApprove', policy, sessionMinimum(actor))))
      throw invalid();
  }
  const redeem = {
    requestId,
    requesterScannerId: scannerId,
    requestHash,
    passId,
    needs: row.needs,
  };
  if (row.decided_by_user_id !== null) {
    const admin = await adminApproverOf(ctx.env.DB, actor.orgId, row.decided_by_user_id);
    if (!admin) throw invalid();
    // The id is the admin's user id: the commit fence reads their membership, not a staff row.
    return {
      approver: { id: row.decided_by_user_id, role: 'manager', authEpoch: 0 },
      redeem: { ...redeem, admin },
    };
  }
  if (!row.decided_by_staff_id) throw invalid();
  const staff = await helpStaff(ctx.env.DB, actor.orgId, row.decided_by_staff_id, actor.mode);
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
    redeem,
  };
}
