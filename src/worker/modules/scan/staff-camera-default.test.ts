import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeScanStaff } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { setupStaffAdminTestKit, WireStaffSchema } from './staff-admin-test-fixtures.ts';
import { staffSessionFixture } from './staff-session-test-fixtures.ts';

/** The column comes from this migration; a number change here is the only edit a renumbering needs. */
const CAMERA_MIGRATION = '0562_scan_staff_camera';

const kit = setupStaffAdminTestKit();
const fixture = staffSessionFixture();
beforeAll(fixture.setup);
let orgId: string;
beforeEach(() => {
  orgId = kit.orgId;
});

describe(`staff camera default (${CAMERA_MIGRATION})`, () => {
  it('is set on create, changed and cleared by an edit, and listed', async () => {
    const res = await kit.send('POST', '', {
      orgId,
      name: 'Kim',
      role: 'door',
      cameraDefault: 'on',
    });
    expect(res.status).toBe(201);
    const made = (await res.json()) as { staff: { id: string; cameraDefault?: string } };
    expect(made.staff.cameraDefault).toBe('on');
    const off = await kit.send('PATCH', kit.itemPath(made.staff.id), { cameraDefault: 'off' });
    expect(WireStaffSchema.parse(await off.json()).cameraDefault).toBe('off');
    const stored = await first<{ camera_default: string | null }>(
      kit.env.DB,
      'SELECT camera_default FROM scan_staff WHERE id = ?',
      [made.staff.id],
    );
    expect(stored?.camera_default).toBe('off');
    const cleared = await kit.send('PATCH', kit.itemPath(made.staff.id), { cameraDefault: null });
    expect(WireStaffSchema.parse(await cleared.json())).not.toHaveProperty('cameraDefault');
    await kit.send('PATCH', kit.itemPath(made.staff.id), { cameraDefault: 'on' });
    const listed = (await kit.list()).find((s) => s.id === made.staff.id);
    expect(listed?.cameraDefault).toBe('on');
  });

  it('rejects an unknown camera value', async () => {
    const person = await makeScanStaff(kit.f, { orgId, role: 'door' });
    const res = await kit.send('PATCH', kit.itemPath(person.id), { cameraDefault: 'auto' });
    expect(res.status).toBe(422);
  });

  describe('in the scan session', () => {
    const cameraOf = async (role: 'door' | 'manager', set?: 'on' | 'off') => {
      const { kit: k, session, signIn } = fixture;
      const person = await makeScanStaff(k.fx, { orgId: k.org.id, role });
      if (set)
        await run(k.env.DB, 'UPDATE scan_staff SET camera_default = ? WHERE id = ?', [
          set,
          person.id,
        ]);
      const scanner = await k.scanner({
        templateIds: [fixture.deskTemplate],
        settings: { staffSignIn: true },
      });
      return (await session(await signIn(scanner.headers, person), person.pin)).staff
        ?.cameraDefault;
    };

    it('follows the device for anyone but a manager when unset', async () => {
      expect(await cameraOf('door')).toBeUndefined();
    });
    it('starts a manager with the camera off when unset', async () => {
      expect(await cameraOf('manager')).toBe('off');
    });
    it('uses the person own setting over the role default', async () => {
      expect(await cameraOf('manager', 'on')).toBe('on');
      expect(await cameraOf('door', 'off')).toBe('off');
    });
  });
});
