import type { z } from 'zod';
import type {
  DeviceNotMeSchema,
  ScanApprovalReceiptListSchema,
} from '../../../shared/contracts/scan-badges.ts';
import { isKioskRole } from '../../../shared/scan-roles.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './actor.ts';
import { scanActorChecks, scanPrincipal } from './authority-checks.ts';
import { responderOf } from './help-claim.ts';
import { helpError } from './help-raise-errors.ts';
import { endDisowned } from './override-not-me.ts';
import { verifyOverridePin } from './override-pin.ts';
import { receiptsOfStaff } from './repo-approvals.ts';
import { receiptOf } from './repo-override.ts';

const DAY_MS = 24 * 60 * 60_000;

/** The bound staff member of a staff device; a kiosk, an admin or a signed-out device is refused. */
function boundStaffOf(actor: ScanActor): { staffId: string; scannerId: string } {
  if (isKioskRole(actor.scanner?.deviceRole))
    throw helpError('KIOSK_NOT_ALLOWED', 'A kiosk does not approve.');
  const who = responderOf(actor);
  if (who.userId || !who.staffId || !who.scannerId)
    throw helpError('STAFF_NOT_BOUND', 'Sign in to see your approvals.');
  return { staffId: who.staffId, scannerId: who.scannerId };
}

/** `GET /scan/approvals/receipts`: what the signed-in person's own badge approved in the last 24 hours. */
export async function listApproverReceipts(
  ctx: ServiceContext,
  actor: ScanActor,
): Promise<z.infer<typeof ScanApprovalReceiptListSchema>> {
  const { staffId } = boundStaffOf(actor);
  const rows = await receiptsOfStaff(ctx.env.DB, {
    orgId: actor.orgId,
    mode: actor.mode,
    staffId,
    since: ctx.clock.now() - DAY_MS,
    limit: 100,
  });
  return {
    items: rows.map((r) => ({
      id: r.id,
      at: r.at,
      passLabel: null,
      deviceName: r.deviceName,
      outcome: r.used ? ('used' as const) : ('granted' as const),
      level: r.level,
    })),
  };
}

/**
 * `POST /scan/approvals/{id}/not-me`: the person at their own device says an approval was not them. The
 * personal PIN is checked first, then the portal's disown runs: link ended, PIN cleared, admins told.
 * Another person's approval, or one of another org or mode, is not found.
 */
export async function deviceNotMe(
  ctx: ServiceContext,
  actor: ScanActor,
  overrideId: string,
  body: z.infer<typeof DeviceNotMeSchema>,
): Promise<{ ok: true }> {
  const { staffId, scannerId } = boundStaffOf(actor);
  const r = await receiptOf(ctx.env.DB, overrideId);
  if (!r || r.orgId !== actor.orgId || r.mode !== actor.mode || r.staffId !== staffId)
    throw new NotFoundError('Approval not found.', 'APPROVAL_NOT_FOUND');
  await verifyOverridePin(ctx, { orgId: actor.orgId, scannerId, staffId }, body.pin);
  if (r.badgeEndedAt !== null) return { ok: true };
  const now = ctx.clock.now();
  await endDisowned(ctx, r, {
    overrideId,
    noted: false,
    now,
    purpose: 'org_mode.scan.badge.disown',
    principal: scanPrincipal(actor),
    checks: scanActorChecks(actor, { now }),
    actor: { type: 'scanner', id: scannerId },
  });
  return { ok: true };
}
