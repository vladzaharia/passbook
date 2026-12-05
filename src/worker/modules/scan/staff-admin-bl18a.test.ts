import { beforeEach, describe, expect, it } from 'vitest';
import {
  fakeAuth,
  makeOrg,
  makeScanner,
  makeScanStaff,
  makeUser,
} from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { run } from '../../platform/db.ts';
import { type BadgeKit, badgeKit } from './badge-storage-test-fixtures.ts';
import { seedRolling } from './rolling-test-fixtures.ts';
import { grantScanMembership, ORIGIN } from './test-kit.ts';

const HOUR = 3_600_000;
let b: BadgeKit;
let app: ReturnType<typeof createApp>;
let fake: ReturnType<typeof fakeAuth>;
let adminId: string;

beforeEach(async () => {
  b = await badgeKit();
  fake = fakeAuth(ORIGIN);
  fake.bindSessions(b.db, b.kit.clock);
  app = createApp({ stores: fake.stores, clock: b.kit.clock });
  adminId = (await makeUser(b.kit.fx)).id;
  await grantScanMembership(b.kit.fx, b.kit.org.id, adminId);
});

const headers = () =>
  fake.session({ userId: adminId, roles: ['user'], authTime: b.kit.clock.now() });
const get = (path: string) =>
  app.request(
    `${ORIGIN}/api/v1/${path}${path.includes('?') ? '&' : '?'}orgId=${b.kit.org.id}`,
    { headers: headers() },
    b.kit.env,
  );
const link = (staffId: string, passId: string) =>
  app.request(
    `${ORIGIN}/api/v1/scan-staff/${staffId}/badges?orgId=${b.kit.org.id}`,
    {
      method: 'POST',
      headers: { ...headers(), 'content-type': 'application/json' },
      body: JSON.stringify({ passId, acceptedTags: [] }),
    },
    b.kit.env,
  );

/** A granted override row the way the cap counts it: approved by `approverId` at `at`. */
async function grantOverride(
  orgId: string,
  approverId: string,
  badgeId: string,
  scannerId: string,
  requesterId: string,
  at: number,
  rowOrgId = orgId,
) {
  const id = b.kit.fx.ids.id();
  await run(
    b.db,
    `INSERT INTO scan_overrides (id, org_id, mode, scanner_id, requester_staff_id, requester_auth_epoch, kind,
       request_hash, summary_hash, binding_hash, receipt, needs, state, created_at, expires_at)
     VALUES (?, ?, 'live', ?, ?, 0, 'act', 'r', 's', 'b', ?, 'manager', 'open', ?, ?)`,
    [id, rowOrgId, scannerId, requesterId, id, at, at + HOUR],
  );
  await run(
    b.db,
    `UPDATE scan_overrides SET state = 'granted', approver_staff_id = ?, approver_badge_id = ?,
       approver_auth_epoch = 0, factor = 'rolling', pin_kind = 'none', decided_level = 'medium',
       config_revision = 0, granted_at = ?, grant_expires_at = ? WHERE id = ?`,
    [approverId, badgeId, at, at + HOUR, id],
  );
}

describe('overridesThisHour', () => {
  it('counts this hour for the one manager in this org, never another', async () => {
    const orgId = b.kit.org.id;
    const [m1, m2, requester] = [
      await makeScanStaff(b.kit.fx, { orgId, role: 'manager' }),
      await makeScanStaff(b.kit.fx, { orgId, role: 'manager' }),
      await makeScanStaff(b.kit.fx, { orgId, role: 'door' }),
    ];
    const badge1 = (await (
      await link(m1.id, (await b.pass({ holderEmail: 'holder@org.test' })).id)
    ).json()) as { id: string };
    const badge2 = (await (
      await link(m2.id, (await b.pass({ holderEmail: 'holder@org.test' })).id)
    ).json()) as { id: string };
    const scanner = await b.kit.scanner();
    const now = b.kit.clock.now();
    await grantOverride(orgId, m1.id, badge1.id, scanner.id, requester.id, now - 10_000);
    await grantOverride(orgId, m1.id, badge1.id, scanner.id, requester.id, now - 20_000);
    await grantOverride(orgId, m1.id, badge1.id, scanner.id, requester.id, now - HOUR - 1);
    // The hour is inclusive: a grant at exactly now - 1 h still counts, like the hourly budget.
    await grantOverride(orgId, m1.id, badge1.id, scanner.id, requester.id, now - HOUR);
    await grantOverride(orgId, m2.id, badge2.id, scanner.id, requester.id, now - 5_000);

    // Another org's manager, with a grant this hour, never shows here.
    const other = await makeOrg(b.kit.fx);
    const foreign = await b.foreignStaff();
    const otherScanner = await makeScanner(b.kit.fx, { orgId: other.id });
    const otherRequester = await makeScanStaff(b.kit.fx, { orgId: other.id, role: 'door' });
    await grantOverride(
      orgId,
      m1.id,
      badge1.id,
      otherScanner.id,
      otherRequester.id,
      now - 1_000,
      other.id,
    );
    const counts = Object.fromEntries(
      (
        (await (await get('scan-staff')).json()) as {
          items: { id: string; overridesThisHour: number }[];
        }
      ).items.map((i) => [i.id, i.overridesThisHour]),
    );
    expect(counts[m1.id]).toBe(3);
    expect(counts[m2.id]).toBe(1);
    expect(counts[requester.id]).toBe(0);
    expect(counts[foreign.id]).toBeUndefined();
  });
});

describe('overridesThisHour on staff changes', () => {
  const send = (method: string, path: string, body?: unknown) =>
    app.request(
      `${ORIGIN}/api/v1/${path}${path.includes('?') ? '&' : '?'}orgId=${b.kit.org.id}`,
      {
        method,
        headers: { ...headers(), 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      b.kit.env,
    );

  it('is on the GET, PATCH, unlock-pin and create answers', async () => {
    const orgId = b.kit.org.id;
    const m = await makeScanStaff(b.kit.fx, { orgId, role: 'manager' });
    const requester = await makeScanStaff(b.kit.fx, { orgId, role: 'door' });
    const badge = (await (
      await link(m.id, (await b.pass({ holderEmail: 'h@org.test' })).id)
    ).json()) as {
      id: string;
    };
    const scanner = await b.kit.scanner();
    await grantOverride(orgId, m.id, badge.id, scanner.id, requester.id, b.kit.clock.now() - 5_000);

    const one = await get(`scan-staff/${m.id}`);
    expect(one.status).toBe(200);
    expect(((await one.json()) as { overridesThisHour: number }).overridesThisHour).toBe(1);
    const patched = await send('PATCH', `scan-staff/${m.id}`, { name: 'Renamed' });
    expect(patched.status).toBe(200);
    expect(((await patched.json()) as { overridesThisHour: number }).overridesThisHour).toBe(1);
    const unlocked = await send('POST', `scan-staff/${m.id}/unlock-pin`);
    expect(unlocked.status).toBe(200);
    expect(((await unlocked.json()) as { overridesThisHour: number }).overridesThisHour).toBe(1);
    const created = await send('POST', 'scan-staff', { orgId, name: 'New one', role: 'door' });
    expect(created.status).toBe(201);
    expect(
      ((await created.json()) as { staff: { overridesThisHour: number } }).staff.overridesThisHour,
    ).toBe(0);
  });
});

describe('badge factor', () => {
  it('is rolling for a rolling pass and static for any other', async () => {
    const staff = await makeScanStaff(b.kit.fx, { orgId: b.kit.org.id, role: 'manager' });
    const plain = await b.pass({ holderEmail: 'holder@org.test' });
    const rolling = await b.pass({ holderEmail: 'holder@org.test' });
    await seedRolling(b.kit, rolling);
    const a = (await (await link(staff.id, plain.id)).json()) as { id: string; factor: string };
    const r = (await (await link(staff.id, rolling.id)).json()) as { id: string; factor: string };
    expect(a.factor).toBe('static');
    expect(r.factor).toBe('rolling');
    const list = (await (await get(`scan-staff/${staff.id}/badges`)).json()) as {
      items: { id: string; factor: string }[];
    };
    expect(Object.fromEntries(list.items.map((i) => [i.id, i.factor]))).toEqual({
      [a.id]: 'static',
      [r.id]: 'rolling',
    });
  });
});
