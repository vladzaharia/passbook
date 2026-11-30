import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { createFakeIdp, type FakeIdp, installFakeIdp } from '../../../../test/helpers/fake-idp.ts';
import { fixtures, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { harness, type TestHarness } from '../auth/test-support.ts';

let h: TestHarness;
let idp: FakeIdp;
const f = () => fixtures(h.env, h.clock);
beforeEach(async () => {
  h = await harness();
  idp = createFakeIdp();
  installFakeIdp(h.env, idp);
});
afterEach(() => h.restore());

const HOUR = 3600_000;
async function person(authTime?: number) {
  const user = await makeUser(f());
  const s = await makeSession(f(), {
    userId: user.id,
    roles: ['admin', 'user'],
    ...(authTime === undefined ? {} : { authTime }),
  });
  return { user, headers: s.headers };
}
const roles = (id: string, value: string) =>
  run(h.env.DB, 'UPDATE users SET last_roles = ? WHERE id = ?', [value, id]);
const patch = (id: string, headers: Record<string, string>) =>
  h.call(`/api/v1/users/${id}`, { method: 'PATCH', headers, json: { status: 'disabled' } });
const statusOf = async (id: string) =>
  (await first<{ status: string }>(h.env.DB, 'SELECT status FROM users WHERE id = ?', [id]))
    ?.status;
async function linked(subject: string) {
  const u = await makeUser(f());
  await run(
    h.env.DB,
    "INSERT INTO auth_identities (provider, subject, user_id, created_at) VALUES ('pocketid', ?, ?, 0)",
    [subject, u.id],
  );
  return u;
}

describe('disabling a platform admin', () => {
  it('refuses a live admin for a person with a fresh step-up', async () => {
    const caller = await person();
    const target = await makeUser(f());
    await roles(target.id, '["admin","user"]');
    await expectProblem(await patch(target.id, caller.headers), 409, 'IDP_PLATFORM_ADMIN');
    expect(await statusOf(target.id)).toBe('active');
  });

  it('refuses when Polaris ID cannot answer', async () => {
    const caller = await person();
    const target = await linked(`sub-${f().ids.id()}`);
    idp.failNext('IDP_UNAVAILABLE', 'lookup');
    await expectProblem(await patch(target.id, caller.headers), 409, 'IDP_PLATFORM_ADMIN');
    expect(await statusOf(target.id)).toBe('active');
  });

  it('refuses a user Polaris ID names as admin before they sign in again', async () => {
    const caller = await person();
    const subject = `sub-${f().ids.id()}`;
    const target = await linked(subject);
    idp.addAccount(subject, { isAdmin: true });
    await expectProblem(await patch(target.id, caller.headers), 409, 'IDP_PLATFORM_ADMIN');
  });

  it('disables a non-admin and a former admin', async () => {
    const caller = await person();
    const plain = await makeUser(f());
    const former = await linked(`sub-${f().ids.id()}`);
    await roles(former.id, '["user"]');
    idp.addAccount(`sub-none-${f().ids.id()}`);
    expect((await patch(plain.id, caller.headers)).status).toBe(200);
    expect((await patch(former.id, caller.headers)).status).toBe(200);
    expect(await statusOf(plain.id)).toBe('disabled');
    expect(await statusOf(former.id)).toBe('disabled');
  });

  it('needs a recent sign-in to revoke an admin sessions, not a plain user', async () => {
    const stale = await person(h.clock.now() - 3 * HOUR);
    const admin = await makeUser(f());
    await roles(admin.id, '["admin","user"]');
    const plain = await makeUser(f());
    const revoke = (id: string) =>
      h.call(`/api/v1/users/${id}/sessions/revoke`, { method: 'POST', headers: stale.headers });
    await expectProblem(await revoke(admin.id), 403, 'STEP_UP_REQUIRED');
    expect((await revoke(plain.id)).status).toBe(200);
    const fresh = await person();
    expect(
      (
        await h.call(`/api/v1/users/${admin.id}/sessions/revoke`, {
          method: 'POST',
          headers: fresh.headers,
        })
      ).status,
    ).toBe(200);
  });
});
