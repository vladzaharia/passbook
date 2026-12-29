import { expect, it } from 'vitest';
import { makeScanStaff } from '../../../../test/helpers/index.ts';
import { setupStaffAdminTestKit } from './staff-admin-test-fixtures.ts';

const kit = setupStaffAdminTestKit();
it('requires a Test admin to explicitly grant and revise each desk permission', async () => {
  const staff = await makeScanStaff(kit.f, { orgId: kit.orgId, role: 'desk' });
  const path = `/${staff.id}/desk-permissions?orgId=${encodeURIComponent(kit.orgId)}`;
  const value = { mayOpen: true, mayReset: true, maySkip: false, revision: 0 };
  expect((await kit.send('PUT', path, value, kit.admin('live'))).status).toBe(403);
  const before = await kit.send('GET', path, undefined, kit.admin('test'));
  expect(await before.json()).toEqual({
    mayOpen: false,
    mayReset: false,
    maySkip: false,
    revision: 0,
  });
  const saved = await kit.send('PUT', path, value, kit.admin('test'));
  expect(saved.status).toBe(200);
  expect(await saved.json()).toEqual({ ...value, revision: 1 });
  expect((await kit.send('PUT', path, value, kit.admin('test'))).status).toBe(409);
  const update = await kit.send(
    'PUT',
    path,
    { ...value, mayReset: false, maySkip: true, revision: 1 },
    kit.admin('test'),
  );
  expect(await update.json()).toEqual({ ...value, mayReset: false, maySkip: true, revision: 2 });
});
