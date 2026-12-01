import { beforeEach, describe, expect, it } from 'vitest';
import { makeScanner, makeScanStaff } from '../../../../test/helpers/index.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { adminGrant } from './repo-admin-grant.ts';
import { getScanner } from './repo-device.ts';
import { bumpStaffAuthEpoch, getStaff } from './repo-staff.ts';
import { setupStaffAdminTestKit } from './staff-admin-test-fixtures.ts';
import { boundStaff } from './staff-binding.ts';
import { STAFF_CODES } from './staff-statements.ts';

const kit = setupStaffAdminTestKit();
let env: typeof kit.env;
let f: typeof kit.f;
let orgId: typeof kit.orgId;
beforeEach(() => {
  ({ env, f, orgId } = kit);
});

/** A device the person is signed in on, under the epoch they have now. */
async function signedInDevice() {
  const staff = await makeScanStaff(f, { orgId, role: 'desk' });
  const scanner = await makeScanner(f, {
    orgId,
    settings: { staffSignIn: true },
    staffId: staff.id,
  });
  return { staff, scanner };
}

/** What the guard does with the binding on the device's next request. */
async function stillBound(scannerId: string, staffId: string) {
  const ctx = createServiceContext(env, { clock: kit.clock });
  const scanner = await getScanner(env.DB, scannerId);
  const staff = await getStaff(env.DB, orgId, staffId);
  if (!scanner) throw new Error('no scanner');
  return (await boundStaff(ctx, scanner, staff)) !== null;
}

describe('the admin write paths end a signed-in device on its next request', () => {
  it('the binding stands while nothing changed', async () => {
    const { staff, scanner } = await signedInDevice();
    expect(await stillBound(scanner.id, staff.id)).toBe(true);
  });

  it.each([
    ['a role change', { role: 'manager' }],
    ['a disable', { disabled: true }],
  ])('%s', async (_name, patch) => {
    const { staff, scanner } = await signedInDevice();
    expect((await kit.send('PATCH', kit.itemPath(staff.id), patch)).status).toBe(200);
    expect(await stillBound(scanner.id, staff.id)).toBe(false);
  });

  it('a PIN reset', async () => {
    const { staff, scanner } = await signedInDevice();
    expect((await kit.send('POST', kit.resetPath(staff.id))).status).toBe(200);
    expect(await stillBound(scanner.id, staff.id)).toBe(false);
  });

  it('a rename alone does not', async () => {
    const { staff, scanner } = await signedInDevice();
    expect((await kit.send('PATCH', kit.itemPath(staff.id), { name: 'Renamed' })).status).toBe(200);
    expect(await stillBound(scanner.id, staff.id)).toBe(true);
  });

  it('bumpStaffAuthEpoch alone does, and leaves another person bound', async () => {
    const { staff, scanner } = await signedInDevice();
    const other = await signedInDevice();
    const ctx = createServiceContext(env, { clock: kit.clock });
    const { authority } = await kit.serviceAuthority(ctx);
    const g = adminGrant(
      ctx,
      'org.scan.staff.update',
      kit.userId,
      authority,
      orgId,
      [],
      STAFF_CODES,
      staff.id,
    );
    bumpStaffAuthEpoch(g, staff.id, ctx.clock.now());
    await g.commit();
    expect(await stillBound(scanner.id, staff.id)).toBe(false);
    expect(await stillBound(other.scanner.id, other.staff.id)).toBe(true);
  });
});
