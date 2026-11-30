import {
  SCAN_HELP_ERROR_STATUS,
  type ScanApprovalPinMode,
  ScanApprovalPinModeSchema,
  type ScanReachFreshAction,
} from '../../../shared/contracts/scan-help.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './guard.ts';
import { requireFreshReach } from './reach-fresh.ts';
import { getStaff } from './repo-staff.ts';
import { verifyNamedPin } from './staff-session.ts';

export const APPROVAL_PIN_SETTING = 'scan.approvalPin';

/** What a decision recorded: the mode in force and whether a PIN was typed at it. */
export interface PinDecision {
  pinMode: ScanApprovalPinMode;
  pinEntered: boolean;
}

/**
 * The org's mode, read from the row on every call (never the isolate cache), so turning a stricter
 * mode on takes hold at once. Anything unreadable falls back to the default, `shared`.
 */
export async function approvalPinMode(db: D1Database, orgId: string): Promise<ScanApprovalPinMode> {
  const row = await db
    .prepare('SELECT value FROM settings WHERE scope = ? AND key = ?')
    .bind(`org:${orgId}`, APPROVAL_PIN_SETTING)
    .first<{ value: string }>();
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
 * admin joined to the device has no PIN: the platform session's step-up stands in.
 */
export async function requireDecisionPin(
  ctx: ServiceContext,
  actor: ScanActor,
  action: ScanReachFreshAction,
  pin: string | undefined,
): Promise<PinDecision> {
  const pinMode = await approvalPinMode(ctx.env.DB, actor.orgId);
  if (actor.principal === 'admin') return { pinMode, pinEntered: false };
  const device = actor.scanner;
  if (pin === undefined) {
    if (pinMode === 'always') {
      ctx.log.info('scan.approval.pin_required', {
        orgId: actor.orgId,
        code: 'APPROVAL_PIN_REQUIRED',
      });
      throw new AppError(
        'APPROVAL_PIN_REQUIRED',
        SCAN_HELP_ERROR_STATUS.APPROVAL_PIN_REQUIRED,
        'Enter your PIN to approve.',
      );
    }
    if (pinMode === 'shared') requireFreshReach(ctx, actor, action);
    return { pinMode, pinEntered: false };
  }
  if (!device || !actor.staff)
    throw new AppError('STAFF_NOT_BOUND', SCAN_HELP_ERROR_STATUS.STAFF_NOT_BOUND, 'Sign in first.');
  const staff = await getStaff(ctx.env.DB, actor.orgId, actor.staff.id);
  if (!staff || staff.disabledAt !== null)
    throw new AppError('STAFF_NOT_BOUND', SCAN_HELP_ERROR_STATUS.STAFF_NOT_BOUND, 'Sign in first.');
  await verifyNamedPin(ctx, device, staff, staff.id, pin);
  return { pinMode, pinEntered: true };
}
