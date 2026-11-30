import type { ServiceContext } from '../../platform/service-context.ts';
import { scopeSessionId } from './actor.ts';
import { approvalPinMode } from './approval-pin.ts';
import type { ScanActor } from './guard.ts';
import { responderOf } from './help-claim.ts';
import { helpError } from './help-raise-errors.ts';
import { APPROVALS_PER_HOUR } from './help-resolve.ts';
import { scanHub } from './live.ts';
import { approveAsUsed, type OnShift, onShiftStaff } from './repo-approvers.ts';
import { approvalsSince } from './repo-help-transition.ts';

const HOUR_MS = 3_600_000;
const refused = (why: string) => helpError('APPROVE_AS_NOT_ALLOWED', why);

export interface ApproveAsSnapshot {
  /** The signed-in person on the requesting device: the approver of record. */
  tapperId: string;
  requesterScannerId: string;
  named: OnShift;
}

/** What the commit records about an Approve as, ids only (`scan.approval.decided`). */
export const approveAsDecision = (a: ApproveAsSnapshot) => ({
  pinMode: 'never' as const,
  pinEntered: false,
  via: 'approve_as' as const,
  requesterScannerId: a.requesterScannerId,
  approverScannerId: a.named.scannerId,
  tappedByStaffId: a.tapperId,
  approveAsStaffId: a.named.id,
});

async function assertBothUnderCap(ctx: ServiceContext, actor: ScanActor, ids: string[]) {
  const since = ctx.clock.now() - HOUR_MS;
  for (const staffId of ids) {
    const at = { orgId: actor.orgId, mode: actor.mode, staffId, since };
    const used =
      (await approvalsSince(ctx.env.DB, { ...at, userId: null })) +
      (await approveAsUsed(ctx.env.DB, at));
    if (used >= APPROVALS_PER_HOUR) {
      ctx.log.warn('scan.help.approver_limited', {
        orgId: actor.orgId,
        code: 'HELP_APPROVER_LIMIT',
      });
      throw helpError('HELP_APPROVER_LIMIT', 'Too many approvals this hour. Ask a manager.');
    }
  }
}

/**
 * Approve as {name} (D29): `never` mode only, a Desk-level request only, on a device with a live
 * staff binding, naming someone else who is on shift in the same session. The list the device saw is
 * advisory: everything is read again here, and the grant fences the named person's row at commit.
 */
export async function loadApproveAs(
  ctx: ServiceContext,
  actor: ScanActor,
  namedId: string,
  deskOk: boolean,
): Promise<ApproveAsSnapshot> {
  if ((await approvalPinMode(ctx.env.DB, actor.orgId)) !== 'never')
    throw refused('Approve as is off for this organization. Enter a PIN.');
  const who = responderOf(actor);
  if (who.userId || !who.staffId || !who.scannerId)
    throw helpError('STAFF_NOT_BOUND', 'Sign in first.');
  if (!deskOk) throw refused('A manager must approve this. Ask for a manager.');
  if (namedId === who.staffId) throw refused('Pick someone else to approve.');
  const sessionId = scopeSessionId(actor);
  if (!sessionId) throw refused('This device is not in a session.');
  const [named] = await onShiftStaff(ctx.env.DB, {
    orgId: actor.orgId,
    mode: actor.mode,
    sessionId,
    exceptScannerId: who.scannerId,
    exceptStaffId: who.staffId,
    now: ctx.clock.now(),
    staffId: namedId,
  });
  if (!named) throw refused('That person is not on shift here.');
  await assertBothUnderCap(ctx, actor, [who.staffId, named.id]);
  return { tapperId: who.staffId, requesterScannerId: who.scannerId, named };
}

/** "Approved in your name on {device}": a doorbell to the named person's device. The scan row is the truth. */
export async function ringApprovedInName(
  ctx: ServiceContext,
  actor: ScanActor,
  a: ApproveAsSnapshot,
  scanId: string,
): Promise<void> {
  try {
    await scanHub(ctx, actor.orgId, actor.mode).toDevice(
      { orgId: actor.orgId, mode: actor.mode, scannerId: a.named.scannerId, now: ctx.clock.now() },
      {
        approvedInName: {
          scanId,
          deviceName: actor.scanner?.name ?? null,
          requesterScannerId: a.requesterScannerId,
        },
      },
      false,
    );
  } catch {
    ctx.log.warn('scan.approval.ring_failed', {
      orgId: actor.orgId,
      code: 'SCAN_APPROVAL_RING_FAILED',
    });
  }
}
