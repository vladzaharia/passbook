import { isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { scopeSessionId } from './actor.ts';
import { type PinDecision, requireDecisionPin } from './approval-pin.ts';
import type { ScanActor } from './guard.ts';
import type { audited } from './repo-admin-grant.ts';
import { isSessionDevice } from './repo-device-staff.ts';
import type { ScanRow } from './repo-scans.ts';

/** Whether the device that wrote a scan is a device of this actor's own scanning session. */
export async function inActorSession(
  ctx: ServiceContext,
  actor: ScanActor,
  scannerId: string | null,
): Promise<boolean> {
  const session = scopeSessionId(actor);
  if (!session || !scannerId) return false;
  return isSessionDevice(ctx.env.DB, scannerId, session, actor.orgId, actor.mode);
}

/**
 * D27: a scan another device wrote. Only a Manager on a Staff device (or an admin joined to one) asks,
 * so a Desk, a Door and a terminal never reach the session read. On a Shared device the PIN must be fresh.
 */
export const isRemoteUndo = (actor: ScanActor, target: Pick<ScanRow, 'scannerId'>): boolean =>
  !!actor.scanner &&
  isStaffDeviceRole(actor.scanner.deviceRole) &&
  target.scannerId !== null &&
  target.scannerId !== actor.scanner.id;

/** The mode's PIN rule for a remote undo: the PIN rides in the request's `approval`, and only the signed-in Manager's own counts. */
export const requireRemoteUndoPin = (
  ctx: ServiceContext,
  actor: ScanActor,
  approval: { pin?: string } | { requestId: string } | { approveAs: string } | undefined,
): Promise<PinDecision> =>
  requireDecisionPin(
    ctx,
    actor,
    'remote_undo',
    approval && 'pin' in approval ? approval.pin : undefined,
  );

/** The audit row of a remote undo: both devices, both people, ids only. It joins the undo's own grant. */
export const remoteUndoAudit = (
  actor: ScanActor,
  target: Pick<ScanRow, 'id' | 'scannerId' | 'staffId'>,
  undoId: string,
  decision: PinDecision | null = null,
): Parameters<typeof audited>[2] => ({
  orgId: actor.orgId,
  actorType: actor.actor.type,
  actorId: actor.actor.id,
  action: 'scan.undo.remote',
  targetType: 'scan',
  targetId: target.id,
  detail: {
    undoId,
    actorScannerId: actor.scanner?.id ?? null,
    actorStaffId: actor.staff?.id ?? null,
    targetScannerId: target.scannerId,
    targetStaffId: target.staffId,
    ...decision,
  },
});
