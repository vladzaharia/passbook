import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../../test/helpers/denial.ts';
import { makeOrg, makeUser, setLimit } from '../../../../../test/helpers/index.ts';
import { run } from '../../../platform/db.ts';
import { f } from '../../api-keys/test-kit.ts';
import {
  challenge,
  person,
  post,
  type Rig,
  rig,
  rowsOf,
  teardown,
} from './invitations-test-fixtures.ts';
import { admin } from './platform-test-fixtures.ts';

let r: Rig;
beforeEach(async () => {
  r = await rig();
});
afterEach(teardown);

const ROLES = ['user', 'developer', 'console', 'personal'] as const;
const EMAIL = 'ada@agency.test';

async function invite(body: object, grantAdmin = false) {
  const who = await admin();
  if (grantAdmin)
    await run(
      r.h.env.DB,
      "INSERT INTO platform_role_grants (id, user_id, role, granted_by, created_at) VALUES (?, ?, 'platform_admin', ?, ?)",
      [f().ids.id(), who.id, who.id, r.h.clock.now()],
    );
  const res = await r.h.call('/api/v1/platform/invitations', {
    method: 'POST',
    headers: who.headers,
    json: { email: r.addr(EMAIL), name: 'Ada', ...body },
  });
  return { res, who };
}

async function made(body: object, grantAdmin = false) {
  const { res } = await invite(body, grantAdmin);
  expect(res.status).toBe(201);
  const b = (await res.json()) as { id: string; link: string };
  return { id: b.id, secret: b.link.split('#')[1] as string };
}

async function signedIn(secret: string) {
  const p = await person(r, EMAIL, [...ROLES]);
  expect((await post(r, '/setup', challenge(secret))).status).toBe(200);
  const id = [...r.idp.signups.keys()].at(-1) as string;
  r.idp.completeSignup(id, p.subject, { email: r.addr(EMAIL), emailVerified: true });
  return p;
}

const accept = (secret: string, headers: Record<string, string>) =>
  post(r, '/accept', { token: secret }, headers);

const staffRows = (userId: string) =>
  rowsOf(
    r,
    `SELECT org_id, role, pin_reset_required, pin_hash, disabled_at FROM scan_staff WHERE user_id = ? ORDER BY org_id`,
    [userId],
  );
const memberRoles = async (userId: string) =>
  Object.fromEntries(
    (await rowsOf(r, 'SELECT org_id, roles FROM org_memberships WHERE user_id = ?', [userId])).map(
      (m) => [m.org_id, m.roles],
    ),
  );
const auditsOf = (action: string, orgId: string) =>
  rowsOf(r, 'SELECT detail, actor_id FROM audit_log WHERE action = ? AND org_id = ?', [
    action,
    orgId,
  ]);

async function secondOrg() {
  return makeOrg(f(), { preset: 'legacy' });
}

describe('multi-org accept', () => {
  it('grants each org its roles and links staff in each org that asked', async () => {
    const two = await secondOrg();
    const inv = await made({
      orgs: [
        { mode: 'existing', orgId: r.orgId, roles: ['pass_operator'], staff: true },
        { mode: 'existing', orgId: two.id, roles: ['read_only'], staff: false },
      ],
    });
    const p = await signedIn(inv.secret);
    expect((await accept(inv.secret, p.session.headers)).status).toBe(200);
    expect(await memberRoles(p.user.id)).toEqual({
      [r.orgId]: '["pass_operator"]',
      [two.id]: '["read_only"]',
    });
    const rows = await staffRows(p.user.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ org_id: r.orgId, role: 'door', pin_reset_required: 1 });
    expect(String(rows[0]?.pin_hash).startsWith('!')).toBe(true);
    expect(await auditsOf('scan_staff.link', r.orgId)).toHaveLength(1);
    expect(await auditsOf('scan_staff.link', two.id)).toHaveLength(0);
    // The same accept again changes nothing.
    expect((await accept(inv.secret, p.session.headers)).status).toBe(200);
    expect(await staffRows(p.user.id)).toHaveLength(1);
  });

  it('an org at its scanning.staff limit keeps the membership, skips the link and says so', async () => {
    const two = await secondOrg();
    const inv = await made({
      orgs: [
        { mode: 'existing', orgId: r.orgId, roles: ['pass_operator'], staff: true },
        { mode: 'existing', orgId: two.id, roles: ['pass_operator'], staff: true },
      ],
    });
    // The seat goes between create and accept: the race the accept-time skip covers.
    await setLimit(r.h.env.DB, two.id, 'scanning.staff', 0);
    const p = await signedIn(inv.secret);
    expect((await accept(inv.secret, p.session.headers)).status).toBe(200);
    expect(Object.keys(await memberRoles(p.user.id)).sort()).toEqual([r.orgId, two.id].sort());
    expect((await staffRows(p.user.id)).map((s) => s.org_id)).toEqual([r.orgId]);
    const skipped = await auditsOf('idp.provision_accept', two.id);
    expect(skipped).toHaveLength(1);
    expect(String(skipped[0]?.detail)).toContain('"staffSkipped":true');
    expect(await auditsOf('scan_staff.link', two.id)).toHaveLength(0);
    expect(await auditsOf('idp.provision_accept', r.orgId)).toHaveLength(0);
  });

  it('counts staff already in the org against the limit', async () => {
    const inv = await made({
      orgs: [{ mode: 'existing', orgId: r.orgId, roles: ['pass_operator'], staff: true }],
    });
    await setLimit(r.h.env.DB, r.orgId, 'scanning.staff', 1);
    await run(
      r.h.env.DB,
      `INSERT INTO scan_staff (id, org_id, name, role, pin_hash, pin_set_at, created_at, updated_at)
       VALUES (?, ?, 'Full', 'door', 'x', 1, 1, 1)`,
      [f().ids.id(), r.orgId],
    );
    const p = await signedIn(inv.secret);
    expect((await accept(inv.secret, p.session.headers)).status).toBe(200);
    expect(await staffRows(p.user.id)).toEqual([]);
    expect(await memberRoles(p.user.id)).toEqual({ [r.orgId]: '["pass_operator"]' });
  });

  it('an existing live link is kept: no second row, no second link audit', async () => {
    const inv = await made({
      orgs: [{ mode: 'existing', orgId: r.orgId, roles: ['pass_operator'], staff: true }],
    });
    const p = await signedIn(inv.secret);
    const staffId = f().ids.id();
    await run(
      r.h.env.DB,
      `INSERT INTO scan_staff (id, org_id, name, role, pin_hash, pin_set_at, user_id, created_at, updated_at)
       VALUES (?, ?, 'Ada', 'manager', 'x', 1, ?, 1, 1)`,
      [staffId, r.orgId, p.user.id],
    );
    expect((await accept(inv.secret, p.session.headers)).status).toBe(200);
    const rows = await staffRows(p.user.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ role: 'manager', pin_reset_required: 0 });
    expect(await auditsOf('scan_staff.link', r.orgId)).toHaveLength(0);
    expect(await auditsOf('idp.provision_accept', r.orgId)).toHaveLength(0);
  });

  it('a revoked staff row does not count as the live link', async () => {
    const inv = await made({
      orgs: [{ mode: 'existing', orgId: r.orgId, roles: ['pass_operator'], staff: true }],
    });
    const p = await signedIn(inv.secret);
    await run(
      r.h.env.DB,
      `INSERT INTO scan_staff (id, org_id, name, role, pin_hash, pin_set_at, user_id, disabled_at, created_at, updated_at)
       VALUES (?, ?, 'Ada', 'door', 'x', 1, ?, 5, 1, 1)`,
      [f().ids.id(), r.orgId, p.user.id],
    );
    expect((await accept(inv.secret, p.session.headers)).status).toBe(200);
    expect((await staffRows(p.user.id)).filter((s) => s.disabled_at === null)).toHaveLength(1);
  });

  it('an existing and a new org together: the new org links staff too', async () => {
    const inv = await made({
      orgs: [
        { mode: 'existing', orgId: r.orgId, roles: ['pass_operator'], staff: false },
        { mode: 'new', name: 'Ada Co', slug: `multi-${r.h.clock.now() % 100_000}`, staff: true },
      ],
    });
    const p = await signedIn(inv.secret);
    expect((await accept(inv.secret, p.session.headers)).status).toBe(200);
    const m = await memberRoles(p.user.id);
    expect(Object.keys(m)).toHaveLength(2);
    const rows = await staffRows(p.user.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.org_id).not.toBe(r.orgId);
    expect(m[String(rows[0]?.org_id)]).toBe('["org_admin"]');
  });

  it('the old single org shape still works, staff included', async () => {
    const inv = await made({
      org: { mode: 'existing', orgId: r.orgId, roles: ['pass_operator'], staff: true },
    });
    const p = await signedIn(inv.secret);
    expect((await accept(inv.secret, p.session.headers)).status).toBe(200);
    expect(await memberRoles(p.user.id)).toEqual({ [r.orgId]: '["pass_operator"]' });
    expect(await staffRows(p.user.id)).toHaveLength(1);
  });

  it('a Platform Admin invitation grants the role and still joins and links its orgs', async () => {
    const inv = await made(
      {
        platformAdmin: true,
        orgs: [{ mode: 'existing', orgId: r.orgId, roles: ['pass_operator'], staff: true }],
      },
      true,
    );
    const p = await signedIn(inv.secret);
    expect((await accept(inv.secret, p.session.headers)).status).toBe(200);
    const grants = await rowsOf(
      r,
      'SELECT role FROM platform_role_grants WHERE user_id = ? AND revoked_at IS NULL',
      [p.user.id],
    );
    expect(grants.map((g) => g.role)).toContain('platform_admin');
    expect(await memberRoles(p.user.id)).toEqual({ [r.orgId]: '["pass_operator"]' });
    expect(await staffRows(p.user.id)).toHaveLength(1);
  });

  it('a failing later statement leaves nothing written', async () => {
    const two = await secondOrg();
    const inv = await made({
      orgs: [
        { mode: 'existing', orgId: r.orgId, roles: ['pass_operator'], staff: true },
        { mode: 'existing', orgId: two.id, roles: ['pass_operator'], staff: true },
      ],
    });
    const p = await signedIn(inv.secret);
    await run(
      r.h.env.DB,
      `CREATE TRIGGER test_staff_fail BEFORE INSERT ON scan_staff WHEN NEW.org_id = '${two.id}'
       BEGIN SELECT RAISE(ABORT, 'boom'); END`,
    );
    await expectProblem(await accept(inv.secret, p.session.headers), 500, 'INTERNAL');
    await run(r.h.env.DB, 'DROP TRIGGER test_staff_fail');
    expect(await memberRoles(p.user.id)).toEqual({});
    expect(await staffRows(p.user.id)).toEqual([]);
    const [row] = await rowsOf(r, 'SELECT accepted_at FROM platform_invitations WHERE id = ?', [
      inv.id,
    ]);
    expect(row?.accepted_at).toBeNull();
    expect(await auditsOf('scan_staff.link', r.orgId)).toHaveLength(0);
  });

  it('refuses an org the inviter may not grant, before anything is stored', async () => {
    const owner = await makeUser(f());
    const personal = await makeOrg(f(), { personalUserId: owner.id });
    const bad = await invite({
      orgs: [{ mode: 'existing', orgId: personal.id, roles: ['pass_operator'], staff: true }],
    });
    await expectProblem(bad.res, 409, 'PROVISION_ORG_PERSONAL');
    const unknown = await invite({
      orgs: [
        { mode: 'existing', orgId: r.orgId, roles: ['pass_operator'] },
        { mode: 'existing', orgId: f().ids.id(), roles: ['pass_operator'] },
      ],
    });
    await expectProblem(unknown.res, 404, 'PROVISION_ORG_NOT_FOUND');
    expect(
      await rowsOf(r, 'SELECT id FROM platform_invitations WHERE email = ?', [r.addr(EMAIL)]),
    ).toEqual([]);
  });

  it('names the field of a refusal on a later row as orgs.<index>.<field>', async () => {
    const owner = await makeUser(f());
    const personal = await makeOrg(f(), { personalUserId: owner.id });
    const bad = await invite({
      orgs: [
        { mode: 'existing', orgId: r.orgId, roles: ['pass_operator'] },
        { mode: 'existing', orgId: personal.id, roles: ['pass_operator'] },
      ],
    });
    const body = (await bad.res.json()) as { issues?: { path: string }[] };
    expect(bad.res.status).toBe(409);
    expect(body.issues?.map((x) => x.path)).toEqual(['orgs.1.orgId']);
    const dup = await invite({
      orgs: [
        { mode: 'existing', orgId: r.orgId, roles: ['pass_operator'] },
        { mode: 'existing', orgId: r.orgId, roles: ['read_only'] },
      ],
    });
    const dupBody = (await dup.res.json()) as { issues?: { path: string }[] };
    expect(dup.res.status).toBe(422);
    expect(dupBody.issues?.map((x) => x.path)).toEqual(['orgs.1.orgId']);
  });
});

describe('staff without Console', () => {
  const groupsOf = (userId: string) =>
    rowsOf(
      r,
      'SELECT group_key FROM idp_group_members WHERE user_id = ? AND removed_at IS NULL ORDER BY group_key',
      [userId],
    );

  it('a staff-only org makes a staff link and no membership, org invitation or console group', async () => {
    const inv = await made({
      orgs: [{ mode: 'existing', orgId: r.orgId, roles: [], staff: true }],
      developer: true,
    });
    const p = await signedIn(inv.secret);
    expect((await accept(inv.secret, p.session.headers)).status).toBe(200);
    expect(await memberRoles(p.user.id)).toEqual({});
    expect(await staffRows(p.user.id)).toHaveLength(1);
    expect((await groupsOf(p.user.id)).map((g) => g.group_key)).not.toContain('passbook_console');
    const paired = await rowsOf(
      r,
      'SELECT id FROM org_invitations WHERE org_id = ? AND email = ?',
      [r.orgId, r.addr(EMAIL)],
    );
    expect(paired).toEqual([]);
    expect(await auditsOf('org_membership.create', r.orgId)).toHaveLength(0);
    expect(await auditsOf('scan_staff.link', r.orgId)).toHaveLength(1);
  });

  it('Staff alone in one org is a valid invitation: a staff link, no membership, no console group', async () => {
    const inv = await made({
      orgs: [{ mode: 'existing', orgId: r.orgId, roles: [], staff: true }],
    });
    const stored = await rowsOf(
      r,
      'SELECT developer, personal, support, platform_admin, org_staff, groups FROM platform_invitations WHERE id = ?',
      [inv.id],
    );
    expect(stored).toEqual([
      { developer: 0, personal: 0, support: 0, platform_admin: 0, org_staff: 0, groups: '[]' },
    ]);
    const p = await signedIn(inv.secret);
    expect((await accept(inv.secret, p.session.headers)).status).toBe(200);
    expect(await memberRoles(p.user.id)).toEqual({});
    expect(await staffRows(p.user.id)).toHaveLength(1);
    expect((await groupsOf(p.user.id)).map((g) => g.group_key)).not.toContain('passbook_console');
    expect(await auditsOf('org_membership.create', r.orgId)).toHaveLength(0);
    expect(await auditsOf('scan_staff.link', r.orgId)).toHaveLength(1);
  });

  it('Staff alone in two orgs links both and makes no membership', async () => {
    const two = await secondOrg();
    const inv = await made({
      orgs: [
        { mode: 'existing', orgId: r.orgId, roles: [], staff: true },
        { mode: 'existing', orgId: two.id, roles: [], staff: true },
      ],
    });
    const p = await signedIn(inv.secret);
    expect((await accept(inv.secret, p.session.headers)).status).toBe(200);
    expect(await memberRoles(p.user.id)).toEqual({});
    expect((await staffRows(p.user.id)).map((s) => s.org_id).sort()).toEqual(
      [r.orgId, two.id].sort(),
    );
  });

  it('refuses a row with no roles and no staff, and a new org row that carries a roles key', async () => {
    const empty = await invite({
      orgs: [{ mode: 'existing', orgId: r.orgId, roles: [], staff: false }],
    });
    const body = (await empty.res.json()) as { issues?: { path: string }[] };
    expect(empty.res.status).toBe(422);
    expect(body.issues?.map((x) => x.path)).toEqual(['orgs.0.roles']);
    const fresh = await invite({
      orgs: [
        { mode: 'new', name: 'Fresh', slug: 'fresh-one', preset: 'legacy', staff: true, roles: [] },
      ],
    });
    expect(fresh.res.status).toBe(422);
  });

  it('refuses support beside a staff-only org with 422 and counts nothing', async () => {
    const before = await rowsOf(
      r,
      "SELECT COUNT(*) AS n FROM counters WHERE key LIKE 'provision:%'",
    );
    const { res } = await invite({
      support: true,
      orgs: [{ mode: 'existing', orgId: r.orgId, roles: [], staff: true }],
    });
    await expectProblem(res, 422, 'PROVISION_SUPPORT_ALONE');
    expect(
      await rowsOf(r, "SELECT COUNT(*) AS n FROM counters WHERE key LIKE 'provision:%'"),
    ).toEqual(before);
  });

  it('Console and Staff together make both', async () => {
    const inv = await made({
      orgs: [{ mode: 'existing', orgId: r.orgId, roles: ['pass_operator'], staff: true }],
    });
    const p = await signedIn(inv.secret);
    expect((await accept(inv.secret, p.session.headers)).status).toBe(200);
    expect(await memberRoles(p.user.id)).toEqual({ [r.orgId]: '["pass_operator"]' });
    expect(await staffRows(p.user.id)).toHaveLength(1);
  });

  it('a staff-only org beside a console org links staff in both, a membership in one', async () => {
    const two = await secondOrg();
    const inv = await made({
      orgs: [
        { mode: 'existing', orgId: r.orgId, roles: [], staff: true },
        { mode: 'existing', orgId: two.id, roles: ['read_only'], staff: true },
      ],
    });
    const p = await signedIn(inv.secret);
    expect((await accept(inv.secret, p.session.headers)).status).toBe(200);
    expect(await memberRoles(p.user.id)).toEqual({ [two.id]: '["read_only"]' });
    expect((await staffRows(p.user.id)).map((s) => s.org_id).sort()).toEqual(
      [r.orgId, two.id].sort(),
    );
  });

  it('the staff name is the person, never the address', async () => {
    const inv = await made({
      orgs: [{ mode: 'existing', orgId: r.orgId, roles: [], staff: true }],
      developer: true,
    });
    const p = await signedIn(inv.secret);
    expect((await accept(inv.secret, p.session.headers)).status).toBe(200);
    const [row] = await rowsOf(r, 'SELECT name FROM scan_staff WHERE user_id = ?', [p.user.id]);
    expect(String(row?.name)).not.toContain('@');
  });

  it('create refuses staff in an org with no free seat, as orgs.<i>.staff', async () => {
    const two = await secondOrg();
    await setLimit(r.h.env.DB, two.id, 'scanning.staff', 0);
    const bad = await invite({
      orgs: [
        { mode: 'existing', orgId: r.orgId, roles: ['pass_operator'], staff: true },
        { mode: 'existing', orgId: two.id, roles: ['pass_operator'], staff: true },
      ],
    });
    const body = (await bad.res.json()) as { issues?: { path: string }[] };
    expect(bad.res.status).toBe(409);
    expect(body.issues?.map((x) => x.path)).toEqual(['orgs.1.staff']);
  });

  it('the practice row does not take a seat', async () => {
    await setLimit(r.h.env.DB, r.orgId, 'scanning.staff', 1);
    await run(
      r.h.env.DB,
      `INSERT INTO scan_staff (id, org_id, name, role, pin_hash, pin_set_at, practice, created_at, updated_at)
       VALUES (?, ?, 'Practice', 'door', 'x', 1, 1, 1, 1)`,
      [f().ids.id(), r.orgId],
    );
    const inv = await made({
      orgs: [{ mode: 'existing', orgId: r.orgId, roles: ['pass_operator'], staff: true }],
    });
    const p = await signedIn(inv.secret);
    expect((await accept(inv.secret, p.session.headers)).status).toBe(200);
    expect(await staffRows(p.user.id)).toHaveLength(1);
  });

  it('each new org counts against the daily new-org limit, not each invitation', async () => {
    const tenNew = (n: number) =>
      Array.from({ length: 10 }, (_, k) => ({
        mode: 'new',
        name: `Agency ${n}-${k}`,
        slug: `agency-${n}-${k}`,
      }));
    expect((await invite({ orgs: tenNew(1) }, true)).res.status).toBe(201);
    expect((await invite({ orgs: tenNew(2), email: r.addr('b@agency.test') })).res.status).toBe(
      201,
    );
    await expectProblem(
      (await invite({ orgs: tenNew(3), email: r.addr('c@agency.test') })).res,
      429,
      'PROVISION_RATE',
    );
  });
});

describe('platform invitation state', () => {
  it('is not revoked while one paired org invitation stays open', async () => {
    const two = await secondOrg();
    const inv = await made({
      orgs: [
        { mode: 'existing', orgId: r.orgId, roles: ['pass_operator'] },
        { mode: 'existing', orgId: two.id, roles: ['read_only'] },
      ],
    });
    await run(
      r.h.env.DB,
      'UPDATE org_invitations SET revoked_at = ? WHERE org_id = ? AND email = ?',
      [r.h.clock.now(), r.orgId, r.addr(EMAIL)],
    );
    const who = await admin();
    const state = async () => {
      const res = await r.h.call('/api/v1/platform/invitations', { headers: who.headers });
      const body = (await res.json()) as { items: { id: string; state: string }[] };
      return body.items.find((x) => x.id === inv.id)?.state;
    };
    expect(await state()).not.toBe('revoked');
    await run(
      r.h.env.DB,
      'UPDATE org_invitations SET revoked_at = ? WHERE org_id = ? AND email = ?',
      [r.h.clock.now(), two.id, r.addr(EMAIL)],
    );
    expect(await state()).toBe('revoked');
  });
});

describe('accept races across orgs', () => {
  const NOTHING = { members: 0, staff: 0 };
  const written = async (userId: string) => ({
    members: (await rowsOf(r, 'SELECT id FROM org_memberships WHERE user_id = ?', [userId])).length,
    staff: (await staffRows(userId)).length,
  });
  const twoConsole = async () => {
    const two = await secondOrg();
    const inv = await made({
      orgs: [
        { mode: 'existing', orgId: r.orgId, roles: ['pass_operator'], staff: true },
        { mode: 'existing', orgId: two.id, roles: ['read_only'], staff: true },
      ],
    });
    return { two, inv };
  };

  it("grants nothing when a later org's paired invitation was revoked", async () => {
    const { two, inv } = await twoConsole();
    const p = await signedIn(inv.secret);
    await run(
      r.h.env.DB,
      'UPDATE org_invitations SET revoked_at = ? WHERE org_id = ? AND email = ?',
      [r.h.clock.now(), two.id, r.addr(EMAIL)],
    );
    await expectProblem(await accept(inv.secret, p.session.headers), 409, 'INVITATION_CONFLICT');
    expect(await written(p.user.id)).toEqual(NOTHING);
  });

  it('refuses when the person already belongs to a later org, and writes nothing more', async () => {
    const { two, inv } = await twoConsole();
    const p = await signedIn(inv.secret);
    await run(
      r.h.env.DB,
      `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at) VALUES ('old', ?, 'dev@agency.test', '["read_only"]', 'h-old', 1, 2, 1)`,
      [two.id],
    );
    await run(
      r.h.env.DB,
      "INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at) VALUES ('old-m', ?, ?, 'old', '[\"org_admin\"]', 1)",
      [two.id, p.user.id],
    );
    await expectProblem(await accept(inv.secret, p.session.headers), 409, 'INVITATION_CONFLICT');
    expect(await memberRoles(p.user.id)).toEqual({ [two.id]: '["org_admin"]' });
    expect(await staffRows(p.user.id)).toEqual([]);
  });

  it('a staff-only accept grants nothing after the creator lost platform admin', async () => {
    const inv = await made({
      orgs: [{ mode: 'existing', orgId: r.orgId, roles: [], staff: true }],
    });
    const p = await signedIn(inv.secret);
    await run(r.h.env.DB, 'UPDATE users SET last_roles = \'["user"]\' WHERE id != ?', [p.user.id]);
    await expectProblem(await accept(inv.secret, p.session.headers), 400, 'INVITATION_INVALID');
    expect(await written(p.user.id)).toEqual(NOTHING);
  });

  it('grants nothing when a later org was suspended between create and accept', async () => {
    const { two, inv } = await twoConsole();
    const p = await signedIn(inv.secret);
    await run(r.h.env.DB, "UPDATE orgs SET status = 'suspended' WHERE id = ?", [two.id]);
    await expectProblem(await accept(inv.secret, p.session.headers), 409, 'INVITATION_CONFLICT');
    expect(await written(p.user.id)).toEqual(NOTHING);
  });

  it('a staff-only accept into a suspended org uses the invitation and says staff was skipped', async () => {
    const inv = await made({
      orgs: [{ mode: 'existing', orgId: r.orgId, roles: [], staff: true }],
    });
    const p = await signedIn(inv.secret);
    await run(r.h.env.DB, "UPDATE orgs SET status = 'suspended' WHERE id = ?", [r.orgId]);
    expect((await accept(inv.secret, p.session.headers)).status).toBe(200);
    expect(await staffRows(p.user.id)).toEqual([]);
    const skipped = await auditsOf('idp.provision_accept', r.orgId);
    expect(skipped).toHaveLength(1);
    expect(String(skipped[0]?.detail)).toContain('"reason":"org"');
  });
});
