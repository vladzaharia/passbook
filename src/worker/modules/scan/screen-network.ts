import type { z } from 'zod';
import type { ScreenNetworkUpdateSchema } from '../../../shared/contracts/scan-screen-network.ts';
import { screenNetworkOf } from '../../../shared/contracts/scan-screen-network.ts';
import { isScreenRole } from '../../../shared/scan-roles.ts';
import { exactlyOne, rowIs } from '../../platform/authority-checks.ts';
import { ConflictError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { validateNetworkList } from '../kiosk/settings.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { kickScreen } from './live.ts';
import {
  adminActorOf,
  adminGrant,
  audited,
  scannerEpoch,
  sessionEpoch,
} from './repo-admin-grant.ts';
import { addScannerPatch } from './repo-scanners.ts';
import { scanningDeviceRow } from './repo-scanning-devices.ts';
import { deviceConfigRevision } from './scanning-device-revision.ts';
import { loadScanningSession } from './scanning-sessions.ts';

const CHANGED = 'This device changed. Reload its settings and try again.';
const CODES = {
  config: 'SCANNING_DEVICE_CHANGED',
  lineage: 'SCANNING_DEVICE_CHANGED',
  stale: 'SCANNING_DEVICE_CHANGED',
} as const;

/** The stored settings as an object; null when they are not one, so the save replaces them rather than merging. */
function storedObject(raw: string): Record<string, unknown> | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * `PUT …/devices/{deviceId}/network`: an admin sets the networks a customer or monitor screen may attach from
 * (D07-05). An empty list lifts the lock. The list lives in `settings.network`, apart from a kiosk's own, so
 * a device type switch keeps it. Settings that are not an object are replaced by one holding only this list.
 */
export async function setScreenNetwork(
  ctx: ServiceContext,
  userId: string,
  sessionId: string,
  id: string,
  input: z.infer<typeof ScreenNetworkUpdateSchema>,
  authority: TenantPassWrite,
): Promise<{ cidrs: string[] }> {
  const session = await loadScanningSession(ctx, sessionId);
  const device = await scanningDeviceRow(ctx.env.DB, session.org_id, id);
  if (
    !device ||
    device.session_id !== sessionId ||
    device.revoked_at !== null ||
    !isScreenRole(device.device_role)
  )
    throw new NotFoundError('Screen not found.', 'SCANNING_DEVICE_NOT_FOUND');
  if (device.mode !== session.mode) throw new ConflictError(CHANGED, 'SCANNING_DEVICE_CHANGED');
  if (input.revision !== undefined && input.revision !== deviceConfigRevision(device))
    throw new ConflictError(CHANGED, 'SCANNING_DEVICE_CHANGED');
  const stored = storedObject(device.settings);
  // null: the stored settings or list are unreadable; the audit records it as such.
  const before = stored ? (screenNetworkOf(device.settings)?.cidrs ?? null) : null;
  if (input.previous !== undefined && String(input.previous) !== String(before))
    throw new ConflictError(CHANGED, 'SCANNING_DEVICE_CHANGED');
  validateNetworkList(input.cidrs, 'screen');
  const g = adminGrant(
    ctx,
    'org_mode.scan.device.update',
    userId,
    authority,
    session.org_id,
    [
      scannerEpoch(id, device.scanner_epoch),
      sessionEpoch(session.id, session.config_epoch),
      exactlyOne('scanning_devices', { scanner_id: id, session_id: session.id }),
      ...(input.revision === undefined
        ? []
        : [rowIs('scanners', id, { name: device.name }, 'stale')]),
    ],
    CODES,
    id,
  );
  addScannerPatch(
    g,
    id,
    { settings: JSON.stringify({ ...stored, network: { cidrs: input.cidrs } }) },
    ctx.clock.now(),
  );
  g.add(
    audited(g, ctx, {
      orgId: session.org_id,
      ...adminActorOf(authority, userId),
      action: 'scan.screen.network_update',
      targetType: 'scanner',
      targetId: id,
      detail: { before, after: input.cidrs },
    }),
  );
  await g.commit();
  await kickScreen(ctx, session.org_id, session.mode, id);
  return { cidrs: input.cidrs };
}
