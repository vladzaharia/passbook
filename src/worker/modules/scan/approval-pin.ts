import {
  type ScanApprovalPinMode,
  ScanApprovalPinModeSchema,
} from '../../../shared/contracts/scan-help.ts';
import type { ScanReachFreshAction } from '../../../shared/contracts/scan-help-events.ts';
import { isRecentSignIn } from '../../../shared/sign-in.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { STEP_UP_SECONDS, stepUpRequired } from '../../platform/sign-in-guard.ts';
import type { ScanActor } from './guard.ts';
import { helpError } from './help-raise-errors.ts';
import { requireFreshReach } from './reach-fresh.ts';
import { approvalPinValue } from './repo-approvers.ts';
import { getStaff } from './repo-staff.ts';
import { verifyNamedPin } from './staff-session.ts';

export const APPROVAL_PIN_SETTING = 'scan.approvalPin';

/** What a decision recorded: the mode in force and whether a PIN was typed at it. */
export interface PinDecision {
  pinMode: ScanApprovalPinMode;
  pinEntered: boolean;
  /** An admin joined to the device decided on a fresh step-up. */
  stepUp?: true;
}

/**
 * The org's mode, read from the row on every call (never the isolate cache), so turning a stricter
 * mode on takes hold at once. Anything unreadable falls back to the default, `shared`.
 */
export async function approvalPinMode(db: D1Database, orgId: string): Promise<ScanApprovalPinMode> {
  const row = await approvalPinValue(db, orgId, APPROVAL_PIN_SETTING);
  if (!row) return 'shared';
  try {
    const parsed = ScanApprovalPinModeSchema.safeParse(JSON.parse(row.value));
    return parsed.success ? parsed.data : 'shared';
  } catch {
    return 'shared';
  }
}

/**
 * The PIN rule of D29 for a decision by the signed-in person: approve, deny and the four other reach
 * actions. `always` needs the person's own PIN (401 `APPROVAL_PIN_REQUIRED`, a wrong one is
 * `PIN_INVALID`); `shared` keeps the 2-minute freshness on Shared devices; `never` asks nothing more
 * than the binding. A PIN that is sent is always checked, and under `shared` it counts as fresh. An
 * admin joined to the device has no PIN: the platform session's step-up (`STEP_UP_SECONDS`) stands in under every mode.
 */
export async function requireDecisionPin(
  ctx: ServiceContext,
  actor: ScanActor,
  action: ScanReachFreshAction,
  pin: string | undefined,
): Promise<PinDecision> {
  const pinMode = await approvalPinMode(ctx.env.DB, actor.orgId);
  if (actor.principal === 'admin') {
    if (!isRecentSignIn(actor.authTime, ctx.clock.now(), STEP_UP_SECONDS))
      // Only break-glass steps up elsewhere; every other method goes back to Polaris ID.
      throw stepUpRequired({ amr: actor.amr === 'breakglass' ? 'breakglass' : 'oidc' });
    return { pinMode, pinEntered: false, stepUp: true };
  }
  const device = actor.scanner;
  if (pin === undefined) {
    if (pinMode === 'always') {
      ctx.log.info('scan.approval.pin_required', {
        orgId: actor.orgId,
        code: 'APPROVAL_PIN_REQUIRED',
      });
      throw helpError('APPROVAL_PIN_REQUIRED', 'Enter your PIN to approve.');
    }
    if (pinMode === 'shared' || device?.staffPinKind === 'door' || device?.staffVia === 'link')
      requireFreshReach(ctx, actor, action);
    return { pinMode, pinEntered: false };
  }
  if (!device || !actor.staff) throw helpError('STAFF_NOT_BOUND', 'Sign in first.');
  const staff = await getStaff(ctx.env.DB, actor.orgId, actor.staff.id, actor.mode);
  if (!staff || staff.disabledAt !== null) throw helpError('STAFF_NOT_BOUND', 'Sign in first.');
  await verifyNamedPin(ctx, device, staff, staff.id, pin);
  return { pinMode, pinEntered: true };
}

/** The `scan.approval.decided` detail of a PIN approval typed on the requesting device. */
export async function pinDecision(ctx: ServiceContext, actor: ScanActor, approverStaffId: string) {
  return {
    pinMode: await approvalPinMode(ctx.env.DB, actor.orgId),
    pinEntered: true,
    via: 'pin' as const,
    requesterScannerId: actor.scanner?.id ?? null,
    approverScannerId: actor.scanner?.id ?? null,
    tappedByStaffId: actor.staff?.id ?? null,
    approverStaffId,
    approveAsStaffId: null,
  };
}
