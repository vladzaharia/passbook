import { beforeEach, describe, expect, it } from 'vitest';
import { makeScanStaff, makeUser } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { staffLinks } from './repo-staff-link.ts';
import { STAFF_PAGE_LIMIT } from './repo-staff-page.ts';
import { setupStaffAdminTestKit } from './staff-admin-test-fixtures.ts';

const kit = setupStaffAdminTestKit();
let f: typeof kit.f;
let env: typeof kit.env;
let orgId: typeof kit.orgId;
beforeEach(() => {
  ({ f, env, orgId } = kit);
});

describe('staffLinks', () => {
  it('reads only the links of the page asked for (Refs #1153)', async () => {
    const a = await makeScanStaff(f, { orgId, name: 'Aaron' });
    const b = await makeScanStaff(f, { orgId, name: 'Bella' });
    const [ua, ub] = [await makeUser(f), await makeUser(f)];
    await run(env.DB, 'UPDATE scan_staff SET user_id = ? WHERE id = ?', [ua.id, a.id]);
    await run(env.DB, 'UPDATE scan_staff SET user_id = ? WHERE id = ?', [ub.id, b.id]);
    // limit 1 reads limit + 1 people: the page's own plus the one that proves there is more.
    const one = await staffLinks(env.DB, orgId, { limit: 1, staffId: a.id });
    expect([...one.keys()]).toEqual([a.id]);
    const all = await staffLinks(env.DB, orgId, { limit: STAFF_PAGE_LIMIT });
    expect([...all.keys()].sort()).toEqual([a.id, b.id].sort());
    const search = await staffLinks(env.DB, orgId, { limit: STAFF_PAGE_LIMIT, q: 'Bell' });
    expect([...search.keys()]).toEqual([b.id]);
  });
});
