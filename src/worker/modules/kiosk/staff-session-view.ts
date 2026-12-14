import type { AppliedType } from '../../../shared/contracts/scan-device-type.ts';
import type { KioskStaffSession } from '../../../shared/contracts/scan-kiosk.ts';
import { isKioskRole } from '../../../shared/scan-roles.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/guard.ts';
import { getScanner } from '../scan/repo-device.ts';
import { getStaff } from '../scan/repo-staff.ts';
import { reportScanDevice } from '../scan/scanning-workspace.ts';
import { bindingEnd, boundStaff } from '../scan/staff-binding.ts';
import { staffLimitsOf } from '../scan/staff-limits.ts';

/**
 * What a kiosk is told about its own staff binding, read after the change: the person's name and role,
 * and when it ends if nobody touches it. Reading does not count as activity.
 */
export async function kioskStaffSession(
  ctx: ServiceContext,
  actor: ScanActor,
): Promise<KioskStaffSession> {
  const id = actor.scanner?.id;
  const row = id ? await getScanner(ctx.env.DB, id) : null;
  if (!row?.staffId) return { staff: null, expiresAt: null };
  const bound = await boundStaff(
    ctx,
    row,
    await getStaff(ctx.env.DB, row.orgId, row.staffId, row.mode),
    false,
  );
  if (!bound) return { staff: null, expiresAt: null };
  const idleEnd = (row.staffSeenAt ?? 0) + staffLimitsOf(row.deviceRole).idleMs;
  return {
    staff: { name: bound.name.slice(0, 80), role: bound.role },
    expiresAt: Math.min(idleEnd, bindingEnd(row)),
  };
}

/** POST /scan/device: the workspace, or for a kiosk its own staff projection. */
export async function reportDeviceView(
  ctx: ServiceContext,
  actor: ScanActor,
  capabilities: Parameters<typeof reportScanDevice>[2],
  applied?: AppliedType,
) {
  const workspace = await reportScanDevice(ctx, actor, capabilities, applied);
  return isKioskRole(actor.scanner?.deviceRole) ? await kioskStaffSession(ctx, actor) : workspace;
}
