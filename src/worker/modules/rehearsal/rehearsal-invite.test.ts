import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { fixtures, makeOrg, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { harness, type TestHarness } from '../auth/test-support.ts';

const LESSON = 'invite-a-member';
const PRACTICE = 'colleague@example.com';

let h: TestHarness;
const f = () => fixtures(h.env, h.clock);
beforeEach(async () => {
  h = await harness();
});
afterEach(() => h.restore());

async function join(userId: string, orgId: string, role: string) {
  const fx = f();
  const invitationId = fx.ids.id();
  const now = h.clock.now();
  const roles = JSON.stringify([role]);
  await run(
    h.env.DB,
    `INSERT INTO org_invitations
      (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
     SELECT ?, ?, primary_email, ?, ?, ?, ?, ? FROM users WHERE id = ?`,
    [invitationId, orgId, roles, fx.ids.token(), now, now + 3600_000, now, userId],
  );
  await run(
    h.env.DB,
    `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [fx.ids.id(), orgId, userId, invitationId, roles, now],
  );
}

/** A member of an existing org with a signed-in Test session, who started the lesson. */
async function member(orgId: string, role: string) {
  const user = await makeUser(f());
  await join(user.id, orgId, role);
  const s = await makeSession(f(), { userId: user.id, roles: ['user', 'console'] });
  const test = { ...s.headers, 'x-passbook-mode': 'test' };
  const started = await h.call(`/api/v1/me/tours/${LESSON}?orgId=${orgId}`, {
    method: 'PUT',
    headers: test,
    json: { status: 'started', step: 0, version: 1, chapter: 0, context: null },
  });
  expect(started.status).toBe(200);
  return { user, test };
}

async function setup() {
  const org = await makeOrg(f());
  const admin = await member(org.id, 'org_admin');
  h.clock.set(h.clock.now() + 1000);
  return { org, admin };
}
type Ctx = Awaited<ReturnType<typeof setup>>;
type Who = { test: Record<string, string> };

type Person = Who & { user: { id: string } };
const lessonStatus = (who: Person, status: string) =>
  run(h.env.DB, 'UPDATE user_tours SET status = ? WHERE user_id = ? AND tour_id = ?', [
    status,
    who.user.id,
    LESSON,
  ]);
/** The practice address works while the lesson runs; any other needs the lesson out of the way (N2). */
const invite = async (c: Ctx, email: string, who: Person = c.admin) => {
  if (email !== PRACTICE) await lessonStatus(who, 'done');
  const res = await invitePost(c, email, who);
  if (email !== PRACTICE) await lessonStatus(who, 'started');
  expect(res.status).toBe(201);
  return ((await res.json()) as { id: string }).id;
};
const invitePost = async (c: Ctx, email: string, who: Person = c.admin) => {
  const res = await h.call(`/api/v1/orgs/${c.org.id}/invitations`, {
    method: 'POST',
    headers: who.test,
    json: { email, roles: ['read_only'] },
  });
  return res;
};
const post = (c: Ctx, path: string, json: object, who: Who = c.admin, mode = 'test') =>
  h.call(`/api/v1/practice${path}?orgId=${c.org.id}`, {
    method: 'POST',
    headers: { ...who.test, 'x-passbook-mode': mode },
    json,
  });
const mark = (c: Ctx, id: string, who: Who = c.admin, mode = 'test') =>
  post(c, '/items', { lessonId: LESSON, kind: 'invite', id }, who, mode);
const revokedAt = async (id: string) =>
  (
    await h.env.DB.prepare('SELECT revoked_at FROM org_invitations WHERE id = ?')
      .bind(id)
      .first<{ revoked_at: number | null }>()
  )?.revoked_at;

describe('practice invitation kind', () => {
  it('is stored without mail, marked, and revoked by Discard', async () => {
    const c = await setup();
    const id = await invite(c, PRACTICE);
    expect(h.mail).toHaveLength(0);
    expect((await mark(c, id)).status).toBe(200);
    const res = await post(c, '/discard', { lessonId: LESSON });
    expect(await res.json()).toEqual({ discarded: 1, failed: [] });
    expect(await revokedAt(id)).not.toBeNull();
    expect((await post(c, '/discard', { lessonId: LESSON })).status).toBe(200);
  });

  it('refuses an address that is not example.com, and never revokes it', async () => {
    const c = await setup();
    for (const email of [
      'real.person@corp.test',
      'a@mail.example.com',
      'a@example.com.corp.test',
    ]) {
      const id = await invite(c, email);
      await expectProblem(await mark(c, id), 404, 'PRACTICE_NOT_FOUND');
      await post(c, '/discard', { lessonId: LESSON });
      expect(await revokedAt(id)).toBeNull();
    }
  });

  it('refuses Live, and does not treat a live session as practice', async () => {
    const c = await setup();
    const id = await invite(c, PRACTICE);
    await expectProblem(await mark(c, id, c.admin, 'live'), 409, 'PRACTICE_TEST_ONLY');
    await expectProblem(
      await post(c, '/discard', { lessonId: LESSON }, c.admin, 'live'),
      409,
      'PRACTICE_TEST_ONLY',
    );
    expect(await revokedAt(id)).toBeNull();
  });

  it("needs the capability to invite, and finds only the sender's own invitation", async () => {
    const c = await setup();
    const id = await invite(c, PRACTICE);
    const reader = await member(c.org.id, 'read_only');
    await expectProblem(await mark(c, id, reader), 403, ['FORBIDDEN', 'INSUFFICIENT_CAPABILITY']);
    const other = await member(c.org.id, 'org_admin');
    h.clock.set(h.clock.now() + 1000);
    await expectProblem(await mark(c, id, other), 404, 'PRACTICE_NOT_FOUND');
    expect(await revokedAt(id)).toBeNull();
  });

  it("does not find another org's invitation", async () => {
    const c = await setup();
    const elsewhere = await makeOrg(f());
    const theirs = await member(elsewhere.id, 'org_admin');
    h.clock.set(h.clock.now() + 1000);
    const res = await h.call(`/api/v1/orgs/${elsewhere.id}/invitations`, {
      method: 'POST',
      headers: theirs.test,
      json: { email: PRACTICE, roles: ['read_only'] },
    });
    const id = ((await res.json()) as { id: string }).id;
    await expectProblem(await mark(c, id), 404, 'PRACTICE_NOT_FOUND');
  });

  it('starts the invite lesson only in Test', async () => {
    const org = await makeOrg(f());
    const user = await makeUser(f());
    await join(user.id, org.id, 'org_admin');
    const s = await makeSession(f(), { userId: user.id, roles: ['user', 'console'] });
    const start = (mode: string) =>
      h.call(`/api/v1/me/tours/${LESSON}?orgId=${org.id}`, {
        method: 'PUT',
        headers: { ...s.headers, 'x-passbook-mode': mode },
        json: { status: 'started', step: 0, version: 1, chapter: 0, context: null },
      });
    await expectProblem(await start('live'), 409, 'PRACTICE_TEST_ONLY');
    expect((await start('test')).status).toBe(200);
  });

  it('discards its own unmarked example.com invitations, and only those', async () => {
    const c = await setup();
    const own = await invite(c, PRACTICE);
    const real = await invite(c, 'real.person@corp.test');
    const other = await member(c.org.id, 'org_admin');
    h.clock.set(h.clock.now() + 1000);
    const theirs = await invite(c, 'someone@example.com', other);
    const res = await post(c, '/discard', { lessonId: LESSON });
    expect(await res.json()).toEqual({ discarded: 1, failed: [] });
    expect(await revokedAt(own)).not.toBeNull();
    expect(await revokedAt(real)).toBeNull();
    expect(await revokedAt(theirs)).toBeNull();
  });

  it('does not mail a resend, and Discard revokes the successor', async () => {
    const c = await setup();
    const first = await invite(c, PRACTICE);
    h.clock.set(h.clock.now() + 1000);
    const res = await h.call(`/api/v1/orgs/${c.org.id}/invitations/${first}/resend`, {
      method: 'POST',
      headers: c.admin.test,
    });
    expect(res.status).toBe(201);
    const next = ((await res.json()) as { id: string }).id;
    expect(h.mail).toHaveLength(0);
    expect((await mark(c, next)).status).toBe(200);
    await post(c, '/discard', { lessonId: LESSON });
    expect(await revokedAt(next)).not.toBeNull();
  });

  it('takes only the practice address while the lesson runs in Test', async () => {
    const c = await setup();
    await expectProblem(await invitePost(c, 'real.person@corp.test'), 422, 'PRACTICE_ADDRESS_ONLY');
    expect((await invitePost(c, PRACTICE)).status).toBe(201);
    await lessonStatus(c.admin, 'done');
    expect((await invitePost(c, 'real.person@corp.test')).status).toBe(201);
  });

  it("does not restrict another org's Test invitations", async () => {
    const c = await setup();
    const elsewhere = await makeOrg(f());
    await join(c.admin.user.id, elsewhere.id, 'org_admin');
    const res = await h.call(`/api/v1/orgs/${elsewhere.id}/invitations`, {
      method: 'POST',
      headers: c.admin.test,
      json: { email: 'real.person@corp.test', roles: ['read_only'] },
    });
    expect(res.status).toBe(201);
    await expectProblem(await invitePost(c, 'real.person@corp.test'), 422, 'PRACTICE_ADDRESS_ONLY');
  });

  it('stops restricting once the lesson is dismissed', async () => {
    const c = await setup();
    await expectProblem(await invitePost(c, 'real.person@corp.test'), 422, 'PRACTICE_ADDRESS_ONLY');
    const end = await h.call(`/api/v1/me/tours/${LESSON}?orgId=${c.org.id}`, {
      method: 'PUT',
      headers: { ...c.admin.test, 'x-passbook-mode': 'live' },
      json: { status: 'dismissed', step: 0, version: 1, chapter: 0, context: null },
    });
    expect(end.status).toBe(200);
    expect((await invitePost(c, 'real.person@corp.test')).status).toBe(201);
  });

  it('does not restrict Live invitations', async () => {
    const c = await setup();
    const res = await h.call(`/api/v1/orgs/${c.org.id}/invitations`, {
      method: 'POST',
      headers: { ...c.admin.test, 'x-passbook-mode': 'live' },
      json: { email: 'real.person@corp.test', roles: ['read_only'] },
    });
    expect(res.status).toBe(201);
  });

  it('sweeps only on the invite lesson or discard-all, and never what was kept', async () => {
    const c = await setup();
    const unmarked = await invite(c, PRACTICE);
    // Another lesson's Discard leaves the unmarked invitation alone.
    expect((await post(c, '/discard', { lessonId: 'import-a-spreadsheet' })).status).toBe(200);
    expect(await revokedAt(unmarked)).toBeNull();
    // Keep it: a later Discard of the invite lesson does not revoke it.
    expect((await post(c, '/keep', { lessonId: LESSON })).status).toBe(200);
    h.clock.set(h.clock.now() + 1000);
    const fresh = await invite(c, 'fresh@example.com');
    await post(c, '/discard', { lessonId: LESSON });
    expect(await revokedAt(unmarked)).toBeNull();
    expect(await revokedAt(fresh)).not.toBeNull();
    // Discard-all sweeps what is left from a later run.
    h.clock.set(h.clock.now() + 1000);
    const later = await invite(c, 'later@example.com');
    await post(c, '/discard', {});
    expect(await revokedAt(later)).not.toBeNull();
    expect(await revokedAt(unmarked)).toBeNull();
  });
});
