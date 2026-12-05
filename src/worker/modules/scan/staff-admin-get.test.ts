import { beforeEach, describe, expect, it } from 'vitest';
import { makeOrg, makeScanStaff } from '../../../../test/helpers/index.ts';
import { setupStaffAdminTestKit, WireStaffSchema } from './staff-admin-test-fixtures.ts';

const staffAdmin = setupStaffAdminTestKit();
const { codeOf, create, itemPath, list, send } = staffAdmin;
let f: typeof staffAdmin.f;
beforeEach(() => {
  ({ f } = staffAdmin);
});

describe('GET /api/v1/scan-staff/{id}', () => {
  it('returns the person as the list shows them', async () => {
    const made = await create('Jordan', 'manager');
    const res = await send('GET', itemPath(made.staff.id));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    const one = WireStaffSchema.parse(await res.json());
    const [listed] = await list();
    expect(one).toEqual(listed);
    expect(one.badgeState).toBe('none');
  });

  it('is a 404 for an unknown id and for another org', async () => {
    const made = await create('Jordan');
    const missing = await send('GET', itemPath(f.ids.id()));
    expect(missing.status).toBe(404);
    expect(await codeOf(missing)).toBe('SCAN_STAFF_NOT_FOUND');
    const other = (await makeOrg(f)).id;
    const elsewhere = await send('GET', itemPath(made.staff.id, other));
    expect(elsewhere.status).toBe(404);
    expect(await codeOf(elsewhere)).toBe('SCAN_STAFF_NOT_FOUND');
  });

  it('is a 404 for another org’s person asked for through an org the caller belongs to', async () => {
    const other = await makeOrg(f);
    const theirs = await makeScanStaff(f, { orgId: other.id, name: 'Their staff' });
    const res = await send('GET', itemPath(theirs.id));
    expect(res.status).toBe(404);
    expect(await codeOf(res)).toBe('SCAN_STAFF_NOT_FOUND');
  });

  it('refuses an anonymous caller', async () => {
    const made = await create('Jordan');
    const res = await send('GET', itemPath(made.staff.id), undefined, {
      origin: 'https://wallet.test',
    });
    expect(res.status).toBe(401);
  });
});
