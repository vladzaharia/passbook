import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fakeAuth, makeScanStaff, makeUser } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { run } from '../../platform/db.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { ROLE_GRANTS } from '../../platform/org-role-grants.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { tenantAuthorityOf } from '../passes/http.ts';
import { type BadgeKit, badgeKit } from './badge-storage-test-fixtures.ts';
import { getStaffAdmin } from './repo-staff.ts';
import { resetStaffPin } from './staff-admin.ts';
import { grantScanMembership, ORIGIN } from './test-kit.ts';

let b: BadgeKit;
let fake: ReturnType<typeof fakeAuth>;
let app: ReturnType<typeof createApp>;
let manager: string;
const original = ROLE_GRANTS.pass_operator;

beforeAll(async () => {
  b = await badgeKit();
  fake = fakeAuth(ORIGIN);
  fake.bindSessions(b.db, b.kit.clock);
  app = createApp({ stores: fake.stores, clock: b.kit.clock });
  manager = (await makeUser(b.kit.fx)).id;
  await grantScanMembership(b.kit.fx, b.kit.org.id, manager, ['pass_operator']);
});
// No role holds scanning:manage without org:manage yet, so give one the grant the Manager role will have.
beforeEach(() => {
  ROLE_GRANTS.pass_operator = [...original, 'scanning:manage'];
});
afterEach(() => {
  ROLE_GRANTS.pass_operator = original;
});

const reset = (staffId: string, userId: string) =>
  app.request(
    `${ORIGIN}/api/v1/scan-staff/${staffId}/reset-pin?orgId=${b.kit.org.id}`,
    {
      method: 'POST',
      headers: fake.session({ userId, roles: ['user'], authTime: b.kit.clock.now() }),
    },
    b.kit.env,
  );

async function linkBadge(staffId: string, ended = false) {
  const pass = await b.pass();
  const now = b.kit.clock.now();
  await run(
    b.db,
    `INSERT INTO scan_staff_badges (id, org_id, staff_id, pass_id, mode, created_by_user_id, created_at, ended_at, end_cause)
     VALUES (?, ?, ?, ?, 'live', NULL, ?, ?, ?)`,
    [
      b.kit.fx.ids.id(),
      b.kit.org.id,
      staffId,
      pass.id,
      now,
      ended ? now : null,
      ended ? 'unlinked' : null,
    ],
  );
}

const COPY =
  'Resetting the PIN of staff who have or had a badge needs the organization manager role.';

describe('staff PIN reset for a badge holder', () => {
  it('needs org:manage when the staff record is linked to a badge', async () => {
    const staff = await makeScanStaff(b.kit.fx, { orgId: b.kit.org.id, role: 'door' });
    await linkBadge(staff.id);
    const res = await reset(staff.id, manager);
    expect(res.status).toBe(403);
    const body = (await res.json()) as { code: string; detail: string };
    expect(body.code).toBe('FORBIDDEN');
    expect(body.detail).toBe(COPY);
  });

  it('still needs org:manage after the badge is unlinked', async () => {
    const staff = await makeScanStaff(b.kit.fx, { orgId: b.kit.org.id, role: 'door' });
    await linkBadge(staff.id, true);
    expect((await reset(staff.id, manager)).status).toBe(403);
    const boss = (await makeUser(b.kit.fx)).id;
    await grantScanMembership(b.kit.fx, b.kit.org.id, boss);
    expect((await reset(staff.id, boss)).status).toBe(200);
  });

  async function managerAuthority() {
    const headers = fake.session({ userId: manager, roles: ['user'], authTime: b.kit.clock.now() });
    const auth = await fake.stores.sessions.resolve((headers.cookie ?? '').split('=')[1] ?? '');
    if (auth?.kind !== 'session') throw new Error('No session');
    const ctx = createServiceContext(b.kit.env, { clock: b.kit.clock });
    const authority = await tenantAuthorityOf(ctx, auth, b.kit.org.id, 'scanning:manage');
    if (authority.kind !== 'session') throw new Error('Expected a session authority');
    return { ctx, auth, authority };
  }
  const observe = async (staffId: string) => {
    const row = await getStaffAdmin(b.db, b.kit.org.id, staffId);
    if (!row) throw new Error('Staff fixture missing');
    return row;
  };

  it('refuses the write itself for a badge holder without org:manage', async () => {
    const staff = await makeScanStaff(b.kit.fx, { orgId: b.kit.org.id, role: 'door' });
    await linkBadge(staff.id);
    const { ctx, auth, authority } = await managerAuthority();
    const refused = resetStaffPin(ctx, auth, authority, await observe(staff.id), false);
    await expect(refused).rejects.toBeInstanceOf(ForbiddenError);
    await expect(refused).rejects.toThrow(COPY);
  });

  it('refuses a reset raced by a badge link', async () => {
    const staff = await makeScanStaff(b.kit.fx, { orgId: b.kit.org.id, role: 'door' });
    const { ctx, auth, authority } = await managerAuthority();
    const observed = await observe(staff.id);
    await linkBadge(staff.id);
    await expect(resetStaffPin(ctx, auth, authority, observed, false)).rejects.toMatchObject({
      status: 409,
      code: 'SCAN_STAFF_CHANGED',
    });
  });

  it('lets org:manage reset it', async () => {
    const staff = await makeScanStaff(b.kit.fx, { orgId: b.kit.org.id, role: 'door' });
    await linkBadge(staff.id);
    const boss = (await makeUser(b.kit.fx)).id;
    await grantScanMembership(b.kit.fx, b.kit.org.id, boss);
    expect((await reset(staff.id, boss)).status).toBe(200);
  });

  it('stays on scanning:manage for an unlinked staff record', async () => {
    const staff = await makeScanStaff(b.kit.fx, { orgId: b.kit.org.id, role: 'door' });
    expect((await reset(staff.id, manager)).status).toBe(200);
  });
});
