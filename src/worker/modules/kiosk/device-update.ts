import type { z } from 'zod';
import type { UpdateSessionDeviceSchema } from '../../../shared/contracts/scan-kiosk-admin.ts';
import { UpdateScanningDeviceSchema } from '../../../shared/contracts/scanning-sessions.ts';
import { ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { scanningDeviceRow } from '../scan/repo-scanning-devices.ts';
import { updateScanningDevice } from '../scan/scanning-devices.ts';
import { loadScanningSession } from '../scan/scanning-sessions.ts';
import { updateKioskDevice } from './device-write.ts';

/**
 * `PATCH …/devices/{id}`: a kiosk takes its name and `kiosk` settings only, any other device takes
 * the usual edit and refuses `kiosk`.
 */
export async function updateSessionDevice(
  ctx: ServiceContext,
  userId: string,
  sessionId: string,
  id: string,
  input: z.infer<typeof UpdateSessionDeviceSchema>,
  authority: TenantPassWrite,
) {
  const session = await loadScanningSession(ctx, sessionId);
  const device = await scanningDeviceRow(ctx.env.DB, session.org_id, id);
  const isKiosk = device?.device_role === 'kiosk';
  if (input.kiosk !== undefined && device && !isKiosk)
    throw new ValidationError(
      'Only a kiosk has kiosk settings.',
      [{ path: 'kiosk', message: 'Only a kiosk has kiosk settings.' }],
      'KIOSK_SETTINGS_NOT_KIOSK',
    );
  if (
    (isKiosk || input.kiosk !== undefined) &&
    Object.keys(input).some((k) => k !== 'name' && k !== 'revision' && k !== 'kiosk')
  )
    throw new ValidationError(
      'A kiosk takes its name and kiosk settings.',
      [],
      'KIOSK_FIELDS_UNAVAILABLE',
    );
  // A rename-only edit of a kiosk takes the same gates as any other edit of it.
  if (isKiosk || input.kiosk !== undefined)
    return updateKioskDevice(
      ctx,
      userId,
      sessionId,
      id,
      { ...input, kiosk: input.kiosk ?? {} },
      authority,
    );
  const { kiosk: _none, ...rest } = input;
  return updateScanningDevice(
    ctx,
    userId,
    sessionId,
    id,
    UpdateScanningDeviceSchema.parse(rest),
    authority,
  );
}
