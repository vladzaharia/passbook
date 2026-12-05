import { exactlyOne } from '../../platform/authority-checks.ts';
import { NotFoundError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { kickScreen } from './live.ts';
import {
  adminActorOf,
  adminGrant,
  audited,
  scannerEpoch,
  sessionEpoch,
} from './repo-admin-grant.ts';
import { scanningDeviceRow } from './repo-scanning-devices.ts';
import { loadScanningSession } from './scanning-sessions.ts';

const CODES = { config: 'SCANNING_DEVICE_CHANGED', lineage: 'SCANNING_DEVICE_CHANGED' } as const;

/**
 * `POST …/devices/{deviceId}/nfc-reader/forget`: the device drops its reader pin on the next refetch (it sees a
 * higher `readerEpoch`). A Staff device or a kiosk only; the reader holds no secret, so nothing is revoked.
 */
export async function forgetNfcReader(
  ctx: ServiceContext,
  userId: string,
  sessionId: string,
  id: string,
  authority: TenantPassWrite,
): Promise<void> {
  const parent = await loadScanningSession(ctx, sessionId);
  const device = await scanningDeviceRow(ctx.env.DB, parent.org_id, id);
  if (!device || device.session_id !== sessionId || device.revoked_at !== null)
    throw new NotFoundError('Device not found.', 'SCANNING_DEVICE_NOT_FOUND');
  if (device.device_role !== 'scan' && device.device_role !== 'kiosk')
    throw new ValidationError(
      'Only a Staff device or a kiosk uses a reader.',
      [],
      'NFC_READER_NOT_SUPPORTED',
    );
  const g = adminGrant(
    ctx,
    'org_mode.scan.device.update',
    userId,
    authority,
    parent.org_id,
    [
      scannerEpoch(id, device.scanner_epoch),
      sessionEpoch(parent.id, parent.config_epoch),
      exactlyOne('scanners', { id, revoked_at: null }),
    ],
    CODES,
    id,
  );
  g.update('scanning_devices', {
    set: { reader_epoch: device.reader_epoch + 1 },
    where: { scanner_id: id, reader_epoch: device.reader_epoch },
    require: 'one',
  });
  g.add(
    audited(g, ctx, {
      orgId: parent.org_id,
      ...adminActorOf(authority, userId),
      action: 'scanner.reader_forgotten',
      targetType: 'scanner',
      targetId: id,
      detail: { sessionId, deviceRole: device.device_role },
    }),
  );
  await g.commit();
  await kickScreen(ctx, parent.org_id, parent.mode, id);
}
