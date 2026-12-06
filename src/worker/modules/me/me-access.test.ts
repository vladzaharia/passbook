import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  fixtures,
  makeOrg,
  makePass,
  makeScanStaff,
  makeSession,
  makeTemplate,
  makeUser,
} from '../../../../test/helpers/index.ts';
import type { MyAccess } from '../../../shared/contracts/index.ts';
import { run } from '../../platform/db.ts';
import { harness, type TestHarness } from '../auth/test-support.ts';

let h: TestHarness;
beforeEach(async () => {
  h = await harness();
});
afterEach(() => h.restore());

const f = () => fixtures(h.env, h.clock);

async function member(userId: string, orgId: string, roles: string[]) {
  const fx = f();
  const invitationId = fx.ids.id();
  const now = h.clock.now();
  await run(
    h.env.DB,
    `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
     SELECT ?, ?, primary_email, ?, ?, ?, ?, ? FROM users WHERE id = ?`,
    [invitationId, orgId, JSON.stringify(roles), fx.ids.token(), now, now + 1000, now, userId],
  );
  await run(
    h.env.DB,
    `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
    [fx.ids.id(), orgId, userId, invitationId, JSON.stringify(roles), now],
  );
}

const get = (headers: Record<string, string>) => h.call('/api/v1/me/access', { headers });
const read = async (headers: Record<string, string>) =>
  (await get(headers)).json() as Promise<MyAccess>;
const areaMap = (areas: { area: string; level: string }[]) =>
  Object.fromEntries(areas.map((a) => [a.area, a.level]));

describe('GET /me/access', () => {
  it('needs a session', async () => {
    expect((await h.call('/api/v1/me/access', {})).status).toBe(401);
  });

  it('is empty for a person with nothing', async () => {
    const fx = f();
    const user = await makeUser(fx);
    const session = await makeSession(fx, { userId: user.id });
    const res = await get(session.headers);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(await res.json()).toEqual({ platform: [], allOrgs: false, orgs: [] });
  });

  it('lists plan, level, add-ons and area levels per org, only for own orgs', async () => {
    const fx = f();
    const user = await makeUser(fx);
    const other = await makeUser(fx);
    const session = await makeSession(fx, { userId: user.id, roles: ['user', 'console'] });
    const mine = await makeOrg(fx, { name: 'Mine', preset: 'trial' });
    const theirs = await makeOrg(fx, { name: 'Theirs' });
    await member(user.id, mine.id, ['manager', 'template_author', 'billing']);
    await member(other.id, theirs.id, ['org_admin']);
    const body = await read(session.headers);
    expect(body.orgs).toHaveLength(1);
    const org = body.orgs[0];
    if (!org) throw new Error('no org');
    expect(org).toMatchObject({
      id: mine.id,
      name: 'Mine',
      kind: 'org',
      testOnly: false,
      plan: { id: 'trial', name: 'Stub' },
      level: 'manager',
      addOns: ['template_author', 'billing'],
      staff: null,
      via: { kind: 'invitation' },
    });
    expect(areaMap(org.areas)).toEqual({
      passes: 'act',
      templates: 'act',
      messages: 'manage',
      scanning: 'manage',
      team: 'view',
      billing: 'manage',
      integrations: 'view',
    });
    expect(body.platform).toEqual([
      expect.objectContaining({ role: 'console', opens: ['console'], via: 'group' }),
    ]);
    const text = JSON.stringify(body);
    expect(text).not.toContain(other.id);
    expect(text).not.toContain('Theirs');
    expect(text).not.toContain('@');
  });

  it('adds a staff-only org with its station and link', async () => {
    const fx = f();
    const user = await makeUser(fx);
    const session = await makeSession(fx, { userId: user.id });
    const org = await makeOrg(fx, { name: 'Door Co' });
    const staff = await makeScanStaff(fx, { orgId: org.id, role: 'desk' });
    await run(h.env.DB, 'UPDATE scan_staff SET user_id = ? WHERE id = ?', [user.id, staff.id]);
    const body = await read(session.headers);
    expect(body.orgs[0]).toMatchObject({
      name: 'Door Co',
      level: null,
      addOns: [],
      staff: { station: 'desk', via: 'link' },
      via: { kind: 'staff' },
    });
    expect(areaMap(body.orgs[0]?.areas ?? []).scanning).toBe('act');
    expect(body.platform).toEqual([
      expect.objectContaining({
        role: 'staff',
        opens: ['scanner'],
        via: 'staff_link',
        since: null,
      }),
    ]);
  });

  it('ignores a disabled staff link', async () => {
    const fx = f();
    const user = await makeUser(fx);
    const session = await makeSession(fx, { userId: user.id });
    const org = await makeOrg(fx, { name: 'Gone' });
    const staff = await makeScanStaff(fx, { orgId: org.id, disabled: true });
    await run(h.env.DB, 'UPDATE scan_staff SET user_id = ? WHERE id = ?', [user.id, staff.id]);
    expect((await read(session.headers)).orgs).toEqual([]);
  });

  it('drops an org once the membership ends', async () => {
    const fx = f();
    const user = await makeUser(fx);
    const session = await makeSession(fx, { userId: user.id });
    const org = await makeOrg(fx, { name: 'Left' });
    await member(user.id, org.id, ['manager']);
    expect((await read(session.headers)).orgs).toHaveLength(1);
    await run(h.env.DB, 'UPDATE org_memberships SET revoked_at = ? WHERE user_id = ?', [
      h.clock.now(),
      user.id,
    ]);
    expect((await read(session.headers)).orgs).toEqual([]);
  });

  it('shows a badge-only org and no Staff role, and drops it when the pass is deleted', async () => {
    const fx = f();
    const user = await makeUser(fx);
    const session = await makeSession(fx, { userId: user.id });
    const org = await makeOrg(fx, { name: 'Badge Co' });
    const pass = await makePass(fx, {
      orgId: org.id,
      template: makeTemplate({ id: `tpl-${fx.ids.id()}` }).resolved,
      ownerUserId: user.id,
    });
    const staff = await makeScanStaff(fx, { orgId: org.id, role: 'manager' });
    await run(
      h.env.DB,
      `INSERT INTO scan_staff_badges (id, org_id, staff_id, pass_id, mode, created_at) VALUES (?, ?, ?, ?, ?, 1)`,
      [fx.ids.id(), org.id, staff.id, pass.id, 'live'],
    );
    const body = await read(session.headers);
    expect(body.orgs[0]).toMatchObject({
      name: 'Badge Co',
      staff: { station: 'manager', via: 'badge' },
      via: { kind: 'staff', at: null },
    });
    expect(body.platform).toEqual([]);
    await run(h.env.DB, 'UPDATE passes SET deleted_at = ? WHERE id = ?', [h.clock.now(), pass.id]);
    const after = await read(session.headers);
    expect(after.orgs).toEqual([]);
    expect(after.platform).toEqual([]);
  });

  it('gives no Staff role for a link in a sandbox org', async () => {
    const fx = f();
    const user = await makeUser(fx);
    const session = await makeSession(fx, { userId: user.id });
    const org = await makeOrg(fx, { name: 'Sandbox', kind: 'developer' });
    const staff = await makeScanStaff(fx, { orgId: org.id, role: 'door' });
    await run(h.env.DB, 'UPDATE scan_staff SET user_id = ? WHERE id = ?', [user.id, staff.id]);
    const body = await read(session.headers);
    expect(body.orgs[0]?.staff).toMatchObject({ via: 'link' });
    expect(body.platform).toEqual([]);
  });

  it('does not count a personal org as Console Access', async () => {
    const fx = f();
    const user = await makeUser(fx);
    const session = await makeSession(fx, { userId: user.id, roles: ['user', 'personal'] });
    const org = await makeOrg(fx, { name: 'Mine', personalUserId: user.id });
    await member(user.id, org.id, ['org_admin']);
    const body = await read(session.headers);
    expect(body.platform.map((p) => p.role)).toEqual(['personal']);
  });

  it('reads Manage on every area for an Admin', async () => {
    const fx = f();
    const user = await makeUser(fx);
    const session = await makeSession(fx, { userId: user.id });
    const org = await makeOrg(fx, { name: 'Admin Co' });
    await member(user.id, org.id, ['org_admin']);
    const areas = areaMap((await read(session.headers)).orgs[0]?.areas ?? []);
    expect(Object.values(areas).every((level) => level === 'manage')).toBe(true);
  });

  it('marks a personal org and shows platform admin as all orgs', async () => {
    const fx = f();
    const user = await makeUser(fx);
    const session = await makeSession(fx, {
      userId: user.id,
      roles: ['admin', 'user', 'developer', 'console', 'personal'],
    });
    const org = await makeOrg(fx, { name: 'Someone', personalUserId: user.id });
    await member(user.id, org.id, ['org_admin']);
    const body = await read(session.headers);
    expect(body.allOrgs).toBe(true);
    expect(body.orgs[0]).toMatchObject({
      name: 'Personal',
      kind: 'personal',
      plan: { id: 'personal', name: 'Personal' },
      via: { kind: 'personal' },
    });
    expect(body.platform.map((p) => p.role)).toEqual([
      'platform_admin',
      'developer',
      'console',
      'personal',
    ]);
    expect(body.platform.find((p) => p.role === 'developer')?.via).toBe('admin');
  });

  it('reports a live grant with its time', async () => {
    const fx = f();
    const user = await makeUser(fx);
    const admin = await makeUser(fx);
    const session = await makeSession(fx, { userId: user.id, roles: ['user', 'developer'] });
    await run(
      h.env.DB,
      `INSERT INTO platform_role_grants (id, user_id, role, granted_by, created_at) VALUES (?, ?, 'developer', ?, ?)`,
      [fx.ids.id(), user.id, admin.id, 1234],
    );
    const body = await read(session.headers);
    expect(body.platform).toEqual([
      {
        role: 'developer',
        opens: ['developers', 'workbench', 'sandbox'],
        via: 'grant',
        since: 1234,
      },
    ]);
  });
});
