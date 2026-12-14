import type { z } from 'zod';
import type { Mode } from '../../../shared/contracts/common.ts';
import type { KioskPinLockSchema } from '../../../shared/contracts/scan-kiosk-admin.ts';
import { exactlyOne } from '../../platform/authority-checks.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { adminActorOf, adminGrant, audited, PAIRING_TABLES } from '../scan/repo-admin-grant.ts';
import { orgTimeZoneOf, orgTimeZoneStmt } from '../scan/repo-org-clock.ts';
import { kioskOrgDayKey, pinOnlyStaffCountStatement, windowStarts } from '../scan/repo-pin-only.ts';
import {
  KIOSK_PIN_HOURLY_CAP,
  kioskAuditKey,
  kioskDailyCap,
  kioskLockedKey,
  pinOnlyDailyCap,
} from '../scan/staff-pin-only.ts';
import { kioskOf } from './control.ts';
import { clearKioskKeysPart, clearOrgKioskParts, kioskPinCounters } from './repo-status-write.ts';

export type KioskPinLockResult = z.infer<typeof KioskPinLockSchema>;
type Scope = KioskPinLockResult['pinLockScope'];

const CODES = { config: 'SCANNING_DEVICE_CHANGED', lineage: 'SCANNING_DEVICE_CHANGED' } as const;
const HOUR_KEY = (id: string) => `scan:pinonly:h:kiosk:${id}`;
const DAY_KEY = (id: string) => `scan:pinonly:d:kiosk:${id}`;
const MARKERS = (id: string) => [
  kioskAuditKey('scanner.kiosk_pin_paused', id),
  kioskAuditKey('scanner.kiosk_pin_daily_limit', id),
  kioskLockedKey(id),
  `${kioskLockedKey(id)}:d`,
];

/** Which budget refuses staff sign-in now, read as the sign-in counts it (the org's local day). */
async function lockState(ctx: ServiceContext, orgId: string, scannerId: string, mode: Mode) {
  const db = ctx.env.DB;
  const [zone, total] = await db.batch([
    orgTimeZoneStmt(db, orgId),
    pinOnlyStaffCountStatement(db, orgId, mode),
  ]);
  const staff = (total?.results?.[0] as { count: number } | undefined)?.count ?? 0;
  const starts = windowStarts(ctx.clock.now(), orgTimeZoneOf(zone));
  const rows = await kioskPinCounters(db, [
    [HOUR_KEY(scannerId), starts.hour],
    [DAY_KEY(scannerId), starts.day],
    [kioskOrgDayKey(orgId), starts.day],
  ]);
  const count = (key: string) => rows.find((r) => r.key === key)?.count ?? 0;
  const orgCap = pinOnlyDailyCap(staff);
  const own =
    count(HOUR_KEY(scannerId)) >= KIOSK_PIN_HOURLY_CAP ||
    count(DAY_KEY(scannerId)) >= kioskDailyCap(staff);
  const orgSpent = count(kioskOrgDayKey(orgId)) >= orgCap;
  const scope: Scope = own ? 'device' : orgSpent ? 'org' : null;
  return { scope, orgSpent, orgCap, orgWindow: starts.day };
}

/** Whether staff sign-in on this kiosk is refused, and by which budget (`device` wins over `org`). */
export async function kioskPinLock(
  ctx: ServiceContext,
  orgId: string,
  scannerId: string,
  mode: Mode,
) {
  const { scope } = await lockState(ctx, orgId, scannerId, mode);
  return { pinLocked: scope !== null, pinLockScope: scope };
}

/**
 * An admin clears a kiosk's PIN lock: its own counters and once-per-window markers go, and the
 * org-wide kiosk counter with its marker too when that is what is spent (it has no other remedy
 * before local midnight). Audited; the answer is read after clearing.
 */
export async function clearKioskPinLock(
  ctx: ServiceContext,
  userId: string,
  sessionId: string,
  id: string,
  authority: TenantPassWrite,
): Promise<KioskPinLockResult> {
  const { device, session } = await kioskOf(ctx, sessionId, id);
  const { org_id: orgId } = session;
  const before = await lockState(ctx, orgId, id, session.mode);
  const g = adminGrant(
    ctx,
    'org_mode.scan.device.pin_clear',
    userId,
    authority,
    orgId,
    [
      exactlyOne('scanners', { id, revoked_at: null }),
      exactlyOne('scanning_devices', { scanner_id: id, session_id: session.id }),
    ],
    CODES,
    id,
    PAIRING_TABLES,
  );
  g.include(clearKioskKeysPart([HOUR_KEY(id), DAY_KEY(id), ...MARKERS(id)]));
  if (before.orgSpent)
    g.include(
      ...clearOrgKioskParts(
        { key: kioskOrgDayKey(orgId), window: before.orgWindow, cap: before.orgCap },
        kioskAuditKey('scanner.kiosk_pin_org_limit', orgId),
      ),
    );
  g.add(
    audited(g, ctx, {
      orgId,
      ...adminActorOf(authority, userId),
      action: 'scan.kiosk.pin_lock_clear',
      targetType: 'scanner',
      targetId: id,
      detail: {
        targetScannerId: id,
        name: device.name,
        ...(before.orgSpent ? { orgWide: true } : {}),
      },
    }),
  );
  await g.commit();
  ctx.log.info('scan.kiosk.pin_lock_cleared', { orgId, code: 'KIOSK_PIN_LOCK_CLEARED' });
  return { scannerId: id, ...(await kioskPinLock(ctx, orgId, id, session.mode)) };
}
