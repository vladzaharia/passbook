import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './actor.ts';
import { approvalPinMode } from './approval-pin.ts';
import { bindingHashOf } from './override-start.ts';
import { getOverride } from './repo-override.ts';
import type { OverrideSpend } from './repo-override-grant.ts';
import { getStaff } from './repo-staff.ts';
import type { ApprovalDecision } from './scan-write-grant.ts';

export interface OverrideSnapshot {
  approver: { id: string; role: 'desk' | 'manager'; authEpoch: number };
  spend: Omit<OverrideSpend, 'scanId'>;
}

/** Every refusal of a grant reads the same: it says nothing of who, what or why. */
const invalid = () =>
  new AppError('APPROVAL_GRANT_INVALID', 409, 'This approval expired. Ask again.');

/**
 * A granted in-person override this device may spend now, on exactly this action. The commit batch
 * re-proves all of it and spends the grant; this read names the approver and refuses early.
 */
export async function loadOverride(
  ctx: ServiceContext,
  actor: ScanActor,
  overrideId: string,
  kind: 'act' | 'undo',
  requestHash: string,
  bindingHash: string,
  deskOk: boolean,
): Promise<OverrideSnapshot> {
  const scannerId = actor.scanner?.id;
  const row = scannerId ? await getOverride(ctx.env.DB, actor.orgId, actor.mode, overrideId) : null;
  if (
    !scannerId ||
    !row ||
    row.scannerId !== scannerId ||
    row.requesterStaffId !== (actor.staff?.id ?? null) ||
    row.kind !== kind ||
    row.state !== 'granted' ||
    row.grantExpiresAt === null ||
    row.grantExpiresAt <= ctx.clock.now() ||
    row.requestHash !== requestHash ||
    row.bindingHash !== bindingHash ||
    !row.approverStaffId ||
    row.approverAuthEpoch === null ||
    (row.needs === 'desk' && !deskOk)
  )
    throw invalid();
  const staff = await getStaff(ctx.env.DB, actor.orgId, row.approverStaffId, actor.mode);
  if (
    !staff ||
    staff.disabledAt !== null ||
    staff.authEpoch !== row.approverAuthEpoch ||
    (staff.role !== 'manager' && !(row.needs === 'desk' && staff.role === 'desk'))
  )
    throw invalid();
  return {
    approver: {
      id: staff.id,
      role: staff.role === 'manager' ? 'manager' : 'desk',
      authEpoch: row.approverAuthEpoch,
    },
    spend: {
      overrideId: row.id,
      scannerId,
      requestHash: row.requestHash,
      bindingHash,
      requesterStaffId: row.requesterStaffId,
      needs: row.needs,
    },
  };
}

/** The `scan.approval.decided` detail of an in-person override: the badge, not a typed PIN; ids only. */
export async function overrideDecision(
  ctx: ServiceContext,
  actor: ScanActor,
  snapshot: OverrideSnapshot,
): Promise<ApprovalDecision> {
  return {
    pinMode: await approvalPinMode(ctx.env.DB, actor.orgId),
    pinEntered: false,
    via: 'badge',
    requesterScannerId: actor.scanner?.id ?? null,
    approverScannerId: actor.scanner?.id ?? null,
    tappedByStaffId: actor.staff?.id ?? null,
    approverStaffId: snapshot.approver.id,
    approveAsStaffId: null,
    overrideId: snapshot.spend.overrideId,
  };
}

/** The override of an act: bound to the pass, the action as resolved (never `auto`) and the amount. */
export async function loadActOverride(
  ctx: ServiceContext,
  actor: ScanActor,
  req: { override?: string | undefined; amount?: number | undefined },
  requestHash: string,
  passId: string,
  actionId: string,
  deskOk: boolean,
): Promise<OverrideSnapshot | null> {
  if (!req.override) return null;
  const bindingHash = await bindingHashOf({
    kind: 'act',
    passId,
    actionId,
    amount: req.amount ?? null,
  });
  return loadOverride(ctx, actor, req.override, 'act', requestHash, bindingHash, deskOk);
}
