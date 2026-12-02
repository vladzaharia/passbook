import type { z } from 'zod';
import type { KioskPinLockSchema } from '../../../shared/contracts/scan-kiosk-admin.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmt } from '../audit/repo.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { adminActorOf } from '../scan/repo-admin-grant.ts';
import { orgTimeZoneOf, orgTimeZoneStmt } from '../scan/repo-org-clock.ts';
import { pinOnlyGateStatements, windowStarts } from '../scan/repo-pin-only.ts';
import { KIOSK_PIN_HOURLY_CAP, kioskDailyCap } from '../scan/staff-pin-only.ts';
import { kioskOf } from './control.ts';
import { clearKioskPinCountersStmt, kioskPinCounters } from './repo-status-write.ts';

export type KioskPinLockResult = z.infer<typeof KioskPinLockSchema>;

const keysOf = (scannerId: string) => ({
  hour: `scan:pinonly:h:kiosk:${scannerId}`,
  day: `scan:pinonly:d:kiosk:${scannerId}`,
});

/**
 * Whether this kiosk's own wrong-PIN budget is spent for the current hour or day (the org's local
 * day, as the sign-in counts it). The org-wide kiosk counter is not read: clearing never resets it.
 */
export async function kioskPinLocked(
  ctx: ServiceContext,
  orgId: string,
  scannerId: string,
): Promise<boolean> {
  const db = ctx.env.DB;
  const [zone, total] = await db.batch([
    orgTimeZoneStmt(db, orgId),
    pinOnlyGateStatements(db, orgId)[2] as D1PreparedStatement,
  ]);
  const staff = (total?.results?.[0] as { count: number } | undefined)?.count ?? 0;
  const starts = windowStarts(ctx.clock.now(), orgTimeZoneOf(zone));
  const keys = keysOf(scannerId);
  const rows = await kioskPinCounters(db, [
    [keys.hour, starts.hour],
    [keys.day, starts.day],
  ]);
  const count = (key: string) => rows.find((r) => r.key === key)?.count ?? 0;
  return count(keys.hour) >= KIOSK_PIN_HOURLY_CAP || count(keys.day) >= kioskDailyCap(staff);
}

/** An admin clears a kiosk's PIN lock: its own hour and day counters go, and the next correct PIN signs in. Audited. */
export async function clearKioskPinLock(
  ctx: ServiceContext,
  userId: string,
  sessionId: string,
  id: string,
  authority: TenantPassWrite,
): Promise<KioskPinLockResult> {
  const { device, session } = await kioskOf(ctx, sessionId, id);
  const db = ctx.env.DB;
  const keys = keysOf(id);
  await db.batch([
    clearKioskPinCountersStmt(db, keys.hour, keys.day),
    auditStmt(db, ctx, {
      orgId: session.org_id,
      ...adminActorOf(authority, userId),
      action: 'scan.kiosk.pin_lock_clear',
      targetType: 'scanner',
      targetId: id,
      detail: { targetScannerId: id, name: device.name },
    }),
  ]);
  ctx.log.info('scan.kiosk.pin_lock_cleared', {
    orgId: session.org_id,
    code: 'KIOSK_PIN_LOCK_CLEARED',
  });
  return { scannerId: id, pinLocked: false };
}
