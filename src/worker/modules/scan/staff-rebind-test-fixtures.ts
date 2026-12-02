import { expect } from 'vitest';
import { run } from '../../platform/db.ts';

/** Sign the staff member in again on a device, as a PIN sign-in after a role, PIN or disable change. */
export async function rebindStaff(
  db: D1Database,
  scannerId: string,
  staffId: string,
  now: number,
): Promise<void> {
  await run(
    db,
    'UPDATE scanners SET staff_id = ?, staff_since = ?, staff_auth_epoch = (SELECT auth_epoch FROM scan_staff WHERE id = ?), staff_seen_at = ?, staff_until = NULL, updated_at = updated_at + 1 WHERE id = ?',
    [staffId, now, staffId, now, scannerId],
  );
}

/** A request still carrying the pre-change binding is refused at once and shows nothing from the old role. */
export async function expectBindingEnded(send: () => Response | Promise<Response>): Promise<void> {
  const response = await send();
  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({ code: 'STAFF_REQUIRED' });
}
