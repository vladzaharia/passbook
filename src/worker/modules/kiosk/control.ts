import type { z } from 'zod';
import type { ScanDevicePauseSchema } from '../../../shared/contracts/scan-session.ts';
import { exactlyOne } from '../../platform/authority-checks.ts';
import { maxNow } from '../../platform/authority-expr.ts';
import { AppError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { scanHub } from '../scan/live.ts';
import { adminActorOf, adminGrant, audited, scannerEpoch } from '../scan/repo-admin-grant.ts';
import { pausedAtOf } from '../scan/repo-device-pause.ts';
import { getConsoleScanner } from '../scan/repo-scanners.ts';
import { type ScanningDeviceRow, scanningDeviceRow } from '../scan/repo-scanning-devices.ts';
import { loadScanningSession } from '../scan/scanning-sessions.ts';
import { requireKioskGates } from './settings.ts';

export type KioskControlResult = z.infer<typeof ScanDevicePauseSchema>;

const CODES = { config: 'SCANNING_DEVICE_CHANGED', lineage: 'SCANNING_DEVICE_CHANGED' } as const;

/** A live kiosk of this session, or not found: a Staff device or Screen has no kiosk controls. */
export async function kioskOf(
  ctx: ServiceContext,
  sessionId: string,
  id: string,
): Promise<{
  device: ScanningDeviceRow;
  session: Awaited<ReturnType<typeof loadScanningSession>>;
}> {
  const session = await loadScanningSession(ctx, sessionId);
  const device = await scanningDeviceRow(ctx.env.DB, session.org_id, id);
  if (
    !device ||
    device.session_id !== sessionId ||
    device.revoked_at !== null ||
    device.device_role !== 'kiosk'
  )
    throw new NotFoundError('Kiosk not found.', 'KIOSK_NOT_FOUND');
  return { device, session };
}

/** An admin pauses or resumes a kiosk (D26). Repeating the state is a no-op. */
export async function setKioskPaused(
  ctx: ServiceContext,
  userId: string,
  sessionId: string,
  id: string,
  paused: boolean,
  authority: TenantPassWrite,
): Promise<KioskControlResult> {
  const { device, session } = await kioskOf(ctx, sessionId, id);
  const { org_id: orgId, mode } = session;
  // Pausing stays allowed after a downgrade; resuming needs the plan again.
  if (!paused) await requireKioskGates(ctx, orgId, mode, null);
  const current = await pausedAtOf(ctx.env.DB, orgId, mode, id);
  const now = ctx.clock.now();
  if ((current !== null) === paused) return { scannerId: id, paused, at: current ?? now };
  const g = adminGrant(
    ctx,
    'org_mode.scan.device.pause',
    userId,
    authority,
    orgId,
    [
      exactlyOne('scanners', { id, paused_at: current, revoked_at: null }),
      exactlyOne('scanning_devices', { scanner_id: id, session_id: session.id }),
    ],
    CODES,
    id,
  );
  g.update('scanners', {
    set: {
      paused_at: paused ? now : null,
      paused_by: paused ? 'admin' : null,
      updated_at: maxNow(now),
    },
    where: { id, paused_at: current },
    returning: ['id'],
  });
  g.add(
    audited(g, ctx, {
      orgId,
      ...adminActorOf(authority, userId),
      action: `scan.device.${paused ? 'pause' : 'resume'}`,
      targetType: 'scanner',
      targetId: id,
      detail: { targetScannerId: id, status: paused ? 'paused' : 'resumed', name: device.name },
    }),
  );
  try {
    await g.commit();
  } catch (error) {
    if (!(error instanceof AppError) || error.code !== CODES.config) throw error;
    const again = await pausedAtOf(ctx.env.DB, orgId, mode, id);
    if ((again !== null) !== paused) throw error;
    return { scannerId: id, paused, at: again ?? now };
  }
  try {
    await scanHub(ctx, orgId, mode).toDevice(
      { orgId, mode, scannerId: id, now },
      { paused },
      false,
    );
  } catch {
    ctx.log.warn('scan.pause.ring_failed', { orgId, code: 'SCAN_PAUSE_RING_FAILED' });
  }
  return { scannerId: id, paused, at: now };
}

/** Reload the kiosk: a new `reloadedAt` in its settings moves the config epoch, and its heartbeat sees it. */
export async function reloadKiosk(
  ctx: ServiceContext,
  userId: string,
  sessionId: string,
  id: string,
  authority: TenantPassWrite,
): Promise<KioskControlResult> {
  // The epoch is read before the settings: an edit between the two fails the commit's epoch check.
  const scanner = await getConsoleScanner(ctx.env.DB, id);
  const { device, session } = await kioskOf(ctx, sessionId, id);
  const { org_id: orgId, mode } = session;
  await requireKioskGates(ctx, orgId, mode, null);
  if (!scanner || scanner.mode !== mode)
    throw new NotFoundError('Kiosk not found.', 'KIOSK_NOT_FOUND');
  const now = ctx.clock.now();
  const stored = JSON.parse(device.settings) as Record<string, unknown>;
  const g = adminGrant(
    ctx,
    'org_mode.scan.device.update',
    userId,
    authority,
    orgId,
    [scannerEpoch(id, scanner.configEpoch), exactlyOne('scanners', { id, revoked_at: null })],
    CODES,
    id,
  );
  g.update('scanners', {
    set: { settings: JSON.stringify({ ...stored, reloadedAt: now }), updated_at: maxNow(now) },
    where: { id },
    require: 'one',
  });
  g.add(
    audited(g, ctx, {
      orgId,
      ...adminActorOf(authority, userId),
      action: 'scan.kiosk.reload',
      targetType: 'scanner',
      targetId: id,
      detail: { name: device.name },
    }),
  );
  await g.commit();
  return {
    scannerId: id,
    paused: (await pausedAtOf(ctx.env.DB, orgId, mode, id)) !== null,
    at: now,
  };
}
