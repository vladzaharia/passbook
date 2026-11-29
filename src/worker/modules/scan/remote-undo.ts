import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmt } from '../audit/repo.ts';
import { scopeSessionId } from './actor.ts';
import type { ScanActor } from './guard.ts';
import { requireFreshReach } from './reach-fresh.ts';
import type { ScanRow } from './repo-scans.ts';

/** Whether the device that wrote a scan is a device of this actor's own scanning session. */
export async function inActorSession(
  ctx: ServiceContext,
  actor: ScanActor,
  scannerId: string | null,
): Promise<boolean> {
  const session = scopeSessionId(actor);
  if (!session || !scannerId) return false;
  const row = await ctx.env.DB.prepare(
    'SELECT 1 AS ok FROM scanning_devices WHERE scanner_id = ? AND session_id = ? AND org_id = ? AND mode = ?',
  )
    .bind(scannerId, session, actor.orgId, actor.mode)
    .first();
  return row !== null;
}

/**
 * D27: a scan another device wrote. Only a Manager on a Staff device (or an admin joined to one) asks,
 * so a Desk, a Door and a terminal never reach the session read. On a Shared device the PIN must be fresh.
 */
export const isRemoteUndo = (actor: ScanActor, target: Pick<ScanRow, 'scannerId'>): boolean =>
  !!actor.scanner &&
  actor.scanner.deviceRole === 'scan' &&
  target.scannerId !== null &&
  target.scannerId !== actor.scanner.id;

export const requireFreshRemoteUndo = (ctx: ServiceContext, actor: ScanActor): void =>
  requireFreshReach(ctx, actor, 'remote_undo');

/** The audit row of a remote undo: both devices, both people, ids only. Written after the undo commits. */
export async function auditRemoteUndo(
  ctx: ServiceContext,
  actor: ScanActor,
  target: Pick<ScanRow, 'id' | 'scannerId' | 'staffId'>,
  undoId: string,
): Promise<void> {
  try {
    await auditStmt(ctx.env.DB, ctx, {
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
      },
    }).run();
  } catch {
    ctx.log.error('scan.undo.remote_audit_failed', {
      orgId: actor.orgId,
      code: 'SCAN_REMOTE_UNDO_AUDIT_FAILED',
    });
  }
}
