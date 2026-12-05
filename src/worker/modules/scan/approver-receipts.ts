import { z } from 'zod';
import type {
  OverrideSummarySchema,
  ScanApprovalReceiptsSchema,
  ScanDeviceNotMeSchema,
} from '../../../shared/contracts/scan-badges.ts';
import { isKioskRole, isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import { AppError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './actor.ts';
import { scanActorChecks, scanPrincipal } from './authority-checks.ts';
import { endDisowned } from './override-not-me.ts';
import { verifyOverridePin } from './override-pin.ts';
import { receiptsOfStaff } from './repo-approvals.ts';
import { getBadgePin } from './repo-badge-pin.ts';
import { receiptOf } from './repo-override.ts';

const DAY_MS = 24 * 60 * 60_000;

/** The bound staff member of a staff device; a kiosk, an admin or a signed-out device is refused. */
function boundStaffOf(actor: ScanActor): { staffId: string; scannerId: string } {
  const device = actor.scanner;
  if (isKioskRole(device?.deviceRole))
    throw new AppError('KIOSK_NOT_ALLOWED', 403, 'A kiosk has no approvals.');
  if (
    actor.apiKeyId ||
    !device ||
    !isStaffDeviceRole(device.deviceRole) ||
    actor.principal !== 'scanner'
  )
    throw new AppError('HELP_RESPONDER_DEVICE', 403, 'Approvals are on a staff device.');
  if (!actor.staff) throw new AppError('STAFF_NOT_BOUND', 403, 'Not signed in. Sign in first.');
  return { staffId: actor.staff.id, scannerId: device.id };
}

const SummaryJson = z.strictObject({
  action: z.string(),
  amount: z.number().nullable(),
  max: z.number().nullable(),
  reason: z.string().nullable(),
  holder: z.string().nullable(),
  device: z.string(),
});

/** What the approver was shown, as stored at grant time; older grants fall back to the stored line. */
function summaryOf(r: { summary: string | null; receipt: string; deviceName: string }) {
  if (r.summary) return SummaryJson.parse(JSON.parse(r.summary));
  return legacySummaryOf(r.receipt, r.deviceName);
}

/** For a grant made before the summary was kept: the approval line from the stored text (`action [amount] on device`); the holder is never stored. */
function legacySummaryOf(receipt: string, device: string): z.infer<typeof OverrideSummarySchema> {
  const head = receipt.slice(
    0,
    receipt.lastIndexOf(' on ') >= 0 ? receipt.lastIndexOf(' on ') : undefined,
  );
  const m = /^(.*?)(?: (\d+(?:\.\d+)?))?$/.exec(head);
  return {
    action: (m?.[1] || head).replaceAll(' ', '_'),
    amount: m?.[2] ? Number(m[2]) : null,
    max: null,
    reason: null,
    holder: null,
    device,
  };
}

/** `GET /scan/approvals/receipts`: what the signed-in person's own badge approved in the last 24 hours. */
export async function listApproverReceipts(
  ctx: ServiceContext,
  actor: ScanActor,
): Promise<z.infer<typeof ScanApprovalReceiptsSchema>> {
  const { staffId } = boundStaffOf(actor);
  const rows = await receiptsOfStaff(ctx.env.DB, {
    orgId: actor.orgId,
    mode: actor.mode,
    staffId,
    since: ctx.clock.now() - DAY_MS,
    limit: 100,
  });
  const now = ctx.clock.now();
  return {
    items: rows.map((r) => ({
      id: r.id,
      at: r.at,
      passLabel: null,
      deviceName: r.deviceName,
      summary: summaryOf(r),
      outcome: r.used
        ? ('used' as const)
        : r.expiresAt <= now
          ? ('expired' as const)
          : ('granted' as const),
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
  body: z.infer<typeof ScanDeviceNotMeSchema>,
): Promise<{ ok: true }> {
  const { staffId, scannerId } = boundStaffOf(actor);
  const r = await receiptOf(ctx.env.DB, overrideId);
  const now = ctx.clock.now();
  if (
    !r ||
    r.orgId !== actor.orgId ||
    r.mode !== actor.mode ||
    r.staffId !== staffId ||
    r.grantedAt === null ||
    r.grantedAt < now - DAY_MS
  )
    throw new NotFoundError('Approval not found.', 'APPROVAL_NOT_FOUND');
  if (r.badgeEndedAt !== null) return { ok: true };
  if (!(await getBadgePin(ctx.env.DB, actor.orgId, staffId))?.hash)
    throw new AppError('BADGE_PIN_NOT_SET', 409, 'No PIN is set. Ask an admin to end the link.');
  await verifyOverridePin(ctx, { orgId: actor.orgId, scannerId, staffId }, body.pin);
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
