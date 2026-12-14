import { expect } from 'vitest';
import { first } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { getScanner } from './repo-device.ts';
import { bindStaff } from './repo-device-staff.ts';
import { getStaffAdmin } from './repo-staff.ts';

/** Sign the staff member in again on a device through the real bind, as a PIN sign-in after a role, PIN or disable change. */
export async function rebindStaff(
  env: Parameters<typeof createServiceContext>[0],
  clock: { now(): number },
  scannerId: string,
  staffId: string,
): Promise<void> {
  const ctx = createServiceContext(env, { clock });
  const scanner = await getScanner(env.DB, scannerId);
  const staff = await getStaffAdmin(env.DB, scanner?.orgId ?? '', staffId);
  if (!scanner || staff?.authEpoch === undefined)
    throw new Error('rebindStaff: missing fixture row');
  // A device in a scanning session binds under that session's epoch, as the sign-in route does.
  const session = await first<{ id: string; config_epoch: number }>(
    env.DB,
    `SELECT s.id, s.config_epoch FROM scanning_devices d JOIN scanning_sessions s ON s.id = d.session_id
     WHERE d.scanner_id = ? AND s.status = 'active'`,
    [scannerId],
  );
  await bindStaff(
    ctx,
    scanner,
    { id: staff.id, authEpoch: staff.authEpoch },
    session ? { id: session.id, configEpoch: session.config_epoch } : undefined,
  );
}

/** A request still carrying the pre-change binding is refused at once and shows nothing from the old role. */
export async function expectBindingEnded(send: () => Response | Promise<Response>): Promise<void> {
  const response = await send();
  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({ code: 'STAFF_REQUIRED' });
}
