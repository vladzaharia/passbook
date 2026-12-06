import { BADGE_LIMITS } from '../../../shared/contracts/scan-badges.ts';
import { KIOSK_COPY } from '../../../shared/copy/scan-kiosk.ts';
import { claim } from '../../platform/counters.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmt } from '../audit/repo.ts';
import type { ScannerRow } from './repo-device.ts';
import { refundSlot, reserveSlot, slotCount, windowStarts } from './repo-pin-only.ts';
import { kioskAuditKey } from './staff-pin-only.ts';

const countOf = (result: D1Result | undefined) =>
  (result?.results?.[0] as { count?: number } | undefined)?.count;

const slotsOf = (ctx: ServiceContext, scanner: ScannerRow, staffId: string) => {
  const window = windowStarts(ctx.clock.now(), undefined).hour;
  return [
    { key: `scan:kapprove:s:${staffId}`, window, cap: BADGE_LIMITS.kioskApprovalsPerStaffHour },
    { key: `scan:kapprove:d:${scanner.id}`, window, cap: BADGE_LIMITS.kioskApprovalsPerDeviceHour },
  ];
};

/** Logs and audits a refused approval once per window, then throws `KIOSK_APPROVAL_CAPPED`. */
async function refuseCapped(
  ctx: ServiceContext,
  scanner: ScannerRow,
  window: number,
): Promise<never> {
  const db = ctx.env.DB;
  const { orgId } = scanner;
  if (await claim(db, kioskAuditKey('approval_capped', scanner.id), window)) {
    ctx.log.warn('scan.kiosk_approval_capped', {
      orgId,
      scannerId: scanner.id,
      code: 'KIOSK_APPROVAL_CAPPED',
    });
    await db
      .batch([
        auditStmt(db, ctx, {
          orgId,
          actorType: 'scanner',
          actorId: scanner.id,
          action: 'scan.kiosk.approval_refused',
          targetType: 'scanner',
          targetId: scanner.id,
          detail: { code: 'KIOSK_APPROVAL_CAPPED', cause: 'capped' },
        }),
      ])
      .catch((error: unknown) =>
        ctx.log.error('scan.badge_audit_failed', { orgId, code: 'AUDIT_FAILED', error }),
      );
  }
  throw new AppError('KIOSK_APPROVAL_CAPPED', 429, KIOSK_COPY.staff.pinLocked);
}

/**
 * Approvals at a kiosk per hour: one counter per staff member (org-wide, so a person cannot spread
 * approvals over kiosks) and one per kiosk. Reserved when an approval is about to be made, so it counts
 * successes only; a cap answers `KIOSK_APPROVAL_CAPPED`, logs and audits once per window. Returns the refund.
 */
export async function reserveKioskApprovalBudget(
  ctx: ServiceContext,
  scanner: ScannerRow,
  staffId: string,
): Promise<() => Promise<void>> {
  const db = ctx.env.DB;
  const slots = slotsOf(ctx, scanner, staffId);
  const results = await db.batch(slots.map((c) => reserveSlot(db, c)));
  const taken = slots.filter((_, i) => countOf(results[i]) !== undefined);
  if (taken.length < slots.length) {
    for (const c of taken) await db.batch([refundSlot(db, c)]);
    return refuseCapped(ctx, scanner, slots[0]?.window ?? 0);
  }
  return async () => {
    await db.batch([...slots].reverse().map((c) => refundSlot(db, c)));
  };
}

/** The same caps as `reserveKioskApprovalBudget`, read without taking a slot: for a path that admits nothing. */
export async function checkKioskApprovalBudget(
  ctx: ServiceContext,
  scanner: ScannerRow,
  staffId: string,
): Promise<void> {
  const db = ctx.env.DB;
  const slots = slotsOf(ctx, scanner, staffId);
  const results = await db.batch(slots.map((c) => slotCount(db, c)));
  const full = slots.some(
    (c, i) => ((results[i]?.results?.[0] as { count?: number } | undefined)?.count ?? 0) >= c.cap,
  );
  if (full) await refuseCapped(ctx, scanner, slots[0]?.window ?? 0);
}
