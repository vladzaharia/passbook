import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fakeAuth, makeScanStaff, makeUser } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { run } from '../../platform/db.ts';
import { ROLE_GRANTS } from '../../platform/org-role-grants.ts';
import { type BadgeKit, badgeKit } from './badge-storage-test-fixtures.ts';
import { grantScanMembership, ORIGIN } from './test-kit.ts';

let b: BadgeKit;
let fake: ReturnType<typeof fakeAuth>;
let app: ReturnType<typeof createApp>;
let manager: string;
const original = ROLE_GRANTS.pass_operator;

// No role holds scanning:manage without org:manage yet, so give one the grant the Manager role will have.
beforeEach(async () => {
  ROLE_GRANTS.pass_operator = [...original, 'scanning:manage'];
  b = await badgeKit();
  fake = fakeAuth(ORIGIN);
  fake.bindSessions(b.db, b.kit.clock);
  app = createApp({ stores: fake.stores, clock: b.kit.clock });
  manager = (await makeUser(b.kit.fx)).id;
  await grantScanMembership(b.kit.fx, b.kit.org.id, manager, ['pass_operator']);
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

async function linkBadge(staffId: string) {
  const pass = await b.pass();
  await run(
    b.db,
    `INSERT INTO scan_staff_badges (id, org_id, staff_id, pass_id, mode, created_by_user_id, created_at)
     VALUES (?, ?, ?, ?, 'live', NULL, ?)`,
    [b.kit.fx.ids.id(), b.kit.org.id, staffId, pass.id, b.kit.clock.now()],
  );
}

describe('staff PIN reset for a badge holder', () => {
  it('needs org:manage when the staff record is linked to a badge', async () => {
    const staff = await makeScanStaff(b.kit.fx, { orgId: b.kit.org.id, role: 'door' });
    await linkBadge(staff.id);
    const res = await reset(staff.id, manager);
    expect(res.status).toBe(403);
    const body = (await res.json()) as { code: string; detail: string };
    expect(body.code).toBe('FORBIDDEN');
    expect(body.detail).toBe(
      'Resetting the PIN of staff with a badge needs the organization manager role.',
    );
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
